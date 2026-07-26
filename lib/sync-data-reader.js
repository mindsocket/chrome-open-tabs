'use strict';

/**
 * Chrome Sync Data reader
 */

const { ClassicLevel } = require('classic-level');

// Multiplication rather than `<<`, which is 32-bit and would wreck the
// millisecond timestamps sync stores. Exact up to 2^53.
function readVarint(buf, pos, end) {
  let val = 0;
  let scale = 1;
  while (pos < end) {
    const b = buf[pos++];
    val += (b & 0x7f) * scale;
    scale *= 128;
    if (!(b & 0x80)) break;
  }
  return { val, pos };
}

function parseProto(buf, start, end) {
  if (start === undefined) start = 0;
  if (end === undefined) end = buf.length;
  const fields = {};
  let pos = start;
  while (pos < end) {
    const tagRead = readVarint(buf, pos, end);
    pos = tagRead.pos;
    if (tagRead.val === 0) break;
    const fieldNum = Math.floor(tagRead.val / 8);
    const wireType = tagRead.val % 8;
    if (!fields[fieldNum]) fields[fieldNum] = [];
    if (wireType === 0) {
      const read = readVarint(buf, pos, end);
      pos = read.pos;
      fields[fieldNum].push(read.val);
    } else if (wireType === 2) {
      const read = readVarint(buf, pos, end);
      pos = read.pos;
      fields[fieldNum].push(buf.slice(pos, pos + read.val));
      pos += read.val;
    } else if (wireType === 1) { pos += 8; }
    else if (wireType === 5) { pos += 4; }
    else break;
  }
  return fields;
}

// The browser holds a LOCK on its sync DB while running. classic-level reports
// that as a generic "Database failed to open", with the detail one or more
// levels down in `cause`, so walk the chain.
function causes(err) {
  const chain = [];
  for (let e = err; e; e = e.cause) chain.push(e);
  return chain;
}

function isLocked(err) {
  return causes(err).some(e =>
    e.code === 'LEVEL_LOCKED' || /lock|temporarily unavailable/i.test(e.message || ''));
}

function rootMessage(err) {
  const chain = causes(err);
  return chain[chain.length - 1].message || err.message;
}

async function extractSessionData(syncDbPath) {
  const db = new ClassicLevel(syncDbPath, { keyEncoding: 'utf8', valueEncoding: 'buffer' });

  try {
    await db.open();
  } catch (err) {
    if (isLocked(err)) err.locked = true;
    // classic-level buries the real reason in the cause chain; surface it.
    else err.message = `cannot open sync database (${rootMessage(err)})`;
    throw err;
  }

  const headers = {};
  const tabsBySession = {};
  // cache_guid → last_updated_timestamp. Session tags are cache guids, so this
  // joins onto the session data below.
  const deviceSyncTimes = {};

  try {
    for await (const [keyStr, buf] of db.iterator()) {
      if (keyStr.startsWith('device_info-dt-')) {
        const info = parseProto(buf);
        const guid = info[1] ? info[1][0].toString('utf8') : null;
        const lastUpdated = info[8] ? info[8][0] : null;
        if (guid && lastUpdated) deviceSyncTimes[guid] = lastUpdated;
        continue;
      }

      if (!keyStr.startsWith('sessions-') || keyStr.endsWith('GlobalMetadata')) continue;

      try {
        const specifics = parseProto(buf);
        const sessionTag = specifics[1] ? specifics[1][0].toString('utf8') : null;
        if (!sessionTag) continue;

        if (specifics[2] && specifics[2][0]) {
          if (!headers[sessionTag]) headers[sessionTag] = { deviceName: '', openTabIds: new Set() };
          const header = parseProto(specifics[2][0]);
          if (header[3] && header[3][0] && Buffer.isBuffer(header[3][0])) {
            headers[sessionTag].deviceName = header[3][0].toString('utf8');
          }
          if (header[2]) {
            header[2].forEach(winBuf => {
              const win = parseProto(winBuf);
              if (win[4]) win[4].forEach(id => headers[sessionTag].openTabIds.add(id));
            });
          }
        } else if (specifics[3] && specifics[3][0]) {
          if (!tabsBySession[sessionTag]) tabsBySession[sessionTag] = [];
          const tab = parseProto(specifics[3][0]);
          const tabId = tab[1] ? tab[1][0] : null;
          if (tabId === null || !tab[7] || tab[7].length === 0) continue;

          const navIndex = (tab[4] && tab[4][0] !== undefined) ? tab[4][0] : tab[7].length - 1;
          const navBuf = tab[7][Math.min(navIndex, tab[7].length - 1)];
          const nav = parseProto(navBuf);
          const url = nav[2] ? nav[2][0].toString('utf8') : '';
          const title = nav[4] ? nav[4][0].toString('utf8') : '';

          if (!url || url.startsWith('chrome-')) continue;
          tabsBySession[sessionTag].push({ tabId, url, title });
        }
      } catch (e) {
        process.stderr.write(`[warn] malformed entry ${keyStr.slice(0, 60)}: ${e.message}\n`);
      }
    }
  } finally {
    await db.close();
  }

  return { headers, tabsBySession, deviceSyncTimes };
}

async function readFromSyncData(profilePath, deviceFilter = null) {
  const syncDbPath = `${profilePath}/Sync Data/LevelDB`;
  const { headers, tabsBySession, deviceSyncTimes } = await extractSessionData(syncDbPath);

  const allTabs = new Map();
  const knownDevices = new Set();
  const syncTimes = new Map();

  for (const [sessionTag, sessionTabs] of Object.entries(tabsBySession)) {
    const header = headers[sessionTag];
    if (!header || header.openTabIds.size === 0) continue;

    const deviceLabel = header.deviceName || sessionTag.slice(0, 12);
    knownDevices.add(deviceLabel);
    if (deviceSyncTimes[sessionTag]) syncTimes.set(deviceLabel, deviceSyncTimes[sessionTag]);

    if (deviceFilter && deviceLabel !== deviceFilter) continue;

    const openTabs = sessionTabs.filter(t => header.openTabIds.has(t.tabId));
    for (const { url, title } of openTabs) {
      if (!allTabs.has(url)) {
        allTabs.set(url, { title: title || '', devices: new Set() });
      }
      const entry = allTabs.get(url);
      entry.devices.add(deviceLabel);
      if (!entry.title && title) entry.title = title;
    }
  }

  return { allTabs, knownDevices, syncTimes };
}

module.exports = { readFromSyncData, parseProto };
