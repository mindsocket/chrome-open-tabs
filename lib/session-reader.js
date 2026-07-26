'use strict';

const fs = require('fs');
const path = require('path');

// Chrome Pickle helpers — ints are 4-byte LE, strings are length-prefixed and 4-byte aligned.
function readInt(buf, pos) {
  return { val: buf.readInt32LE(pos), next: pos + 4 };
}

function readStr(buf, pos) {
  const len = buf.readInt32LE(pos); pos += 4;
  if (len < 0) return { val: null, next: pos };
  const val = buf.slice(pos, pos + len).toString('utf8');
  return { val, next: pos + len + ((-len) & 3) };
}

function readStr16(buf, pos) {
  // Title is stored as UTF-16-LE with a char count prefix
  const charCount = buf.readInt32LE(pos); pos += 4;
  if (charCount < 0) return { val: null, next: pos };
  const byteLen = charCount * 2;
  const val = buf.slice(pos, pos + byteLen).toString('utf16le');
  return { val, next: pos + byteLen + ((-byteLen) & 3) };
}

function parseSNSS(buf) {
  if (buf.slice(0, 4).toString('ascii') !== 'SNSS') {
    throw new Error('Not a Chromium session file (missing SNSS magic)');
  }

  let pos = 8; // skip magic + version

  // tab_id -> { navIndex -> { url, title } }
  const tabNavs = {};
  // tab_ids that are assigned to a window (i.e. actually open)
  const tabsInWindow = new Set();

  while (pos + 2 <= buf.length) {
    const cmdSize = buf.readUInt16LE(pos); pos += 2;
    if (cmdSize === 0 || pos + cmdSize > buf.length) break;
    const cmd = buf.slice(pos, pos + cmdSize);
    pos += cmdSize;

    if (cmd[0] === 0 && cmd.length >= 9) {
      // Command 0: SetTabWindow — tab_id at byte offset 5
      tabsInWindow.add(cmd.readUInt32LE(5));

    } else if (cmd[0] === 6 && cmd.length > 5) {
      // Command 6: UpdateTabNavigation — Chrome Pickle payload
      // Layout: cmd[0]=type, cmd[1..4]=pickle_length, then fields
      try {
        let p = 5; // skip type byte + 4-byte pickle length header
        const { val: tabId, next: p1 } = readInt(cmd, p);
        const { val: navIndex, next: p2 } = readInt(cmd, p1);
        const { val: url, next: p3 } = readStr(cmd, p2);
        const { val: title } = readStr16(cmd, p3);
        if (url && !url.startsWith('chrome://') && !url.startsWith('about:')) {
          if (!tabNavs[tabId]) tabNavs[tabId] = {};
          tabNavs[tabId][navIndex] = { url, title: title || '' };
        }
      } catch (e) {
        process.stderr.write(`[warn] malformed navigation entry: ${e.message}\n`);
      }
    }
  }

  return { tabNavs, tabsInWindow };
}

async function readFromSessionFiles(profilePath) {
  const sessionsDir = path.join(profilePath, 'Sessions');
  if (!fs.existsSync(sessionsDir)) {
    throw new Error(`No sessions directory: ${sessionsDir}`);
  }

  const files = fs.readdirSync(sessionsDir)
    .filter(f => f.startsWith('Session_'))
    .sort()
    .reverse();

  if (files.length === 0) {
    throw new Error('No session files found');
  }

  const sessionFile = path.join(sessionsDir, files[0]);
  const buf = fs.readFileSync(sessionFile);
  const { tabNavs, tabsInWindow } = parseSNSS(buf);

  const allTabs = new Map();
  for (const tabId of [...tabsInWindow].sort((a, b) => a - b)) {
    const navs = tabNavs[tabId];
    if (!navs) continue;
    const maxIndex = Math.max(...Object.keys(navs).map(Number));
    const { url, title } = navs[maxIndex];
    if (!allTabs.has(url)) {
      allTabs.set(url, { title, devices: new Set(['this device']) });
    }
  }

  // No sync metadata here, so the session file's own mtime is the freshness signal.
  const syncTimes = new Map([['this device', fs.statSync(sessionFile).mtimeMs]]);

  return { allTabs, knownDevices: new Set(['this device']), syncTimes };
}

module.exports = { readFromSessionFiles };
