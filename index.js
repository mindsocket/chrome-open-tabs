#!/usr/bin/env node

/**
 * chrome-open-tabs — read open tabs from Chrome sync databases
 *
 * Proto layout (confirmed from data):
 *   SessionSpecifics: field 1=session_tag, field 2=SessionHeader, field 3=SessionTab
 *   SessionHeader:    field 2=SessionWindow[], field 3=device_name
 *   SessionWindow:    field 4=open_tab_ids[] (browser-internal, matches SessionTab.field_1)
 *   SessionTab:       field 1=tab_id, field 4=current_navigation_index, field 7=TabNavigation[]
 *   TabNavigation:    field 2=virtual_url, field 4=title
 */

'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { Command } = require('commander');
const levelup = require('levelup');
const leveldown = require('leveldown');

const DEFAULT_USER_DATA = os.platform() === 'win32'
  ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Google', 'Chrome', 'User Data')
  : path.join(os.homedir(), 'Library/Application Support/Google/Chrome');
const DEFAULT_PROFILE = 'Default';

// --- Protobuf parser ---

function parseProto(buf, start, end) {
  if (start === undefined) start = 0;
  if (end === undefined) end = buf.length;
  const fields = {};
  let pos = start;
  while (pos < end) {
    let tag = 0, shift = 0;
    while (pos < end) {
      const b = buf[pos++];
      tag |= (b & 0x7f) << shift;
      shift += 7;
      if (!(b & 0x80)) break;
    }
    if (tag === 0) break;
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x7;
    if (!fields[fieldNum]) fields[fieldNum] = [];
    if (wireType === 0) {
      let val = 0; shift = 0;
      while (pos < end) {
        const b = buf[pos++];
        val |= (b & 0x7f) << shift;
        shift += 7;
        if (!(b & 0x80)) break;
      }
      fields[fieldNum].push(val);
    } else if (wireType === 2) {
      let len = 0; shift = 0;
      while (pos < end) {
        const b = buf[pos++];
        len |= (b & 0x7f) << shift;
        shift += 7;
        if (!(b & 0x80)) break;
      }
      fields[fieldNum].push(buf.slice(pos, pos + len));
      pos += len;
    } else if (wireType === 1) { pos += 8; }
    else if (wireType === 5) { pos += 4; }
    else break;
  }
  return fields;
}

// --- Session data extractor ---

function extractSessionData(syncDbPath) {
  return new Promise((resolve, reject) => {
    const db = levelup(leveldown(syncDbPath));
    let done = false;
    const fail = (err) => {
      if (done) return;
      done = true;
      const msg = (err.message || '').toLowerCase();
      if (msg.includes('lock') || msg.includes('temporarily unavailable')) {
        reject(new Error(`Chrome database is locked — close Chrome and try again.`));
      } else {
        reject(err);
      }
      db.close(() => {});
    };
    db.on('error', fail);

    // session_tag → { deviceName: string, openTabIds: Set<number> }
    const headers = {};
    // session_tag → [{ tabId: number, url: string, title: string }]
    const tabsBySession = {};

    db.createReadStream()
      .on('data', ({ key, value }) => {
        const keyStr = key.toString();
        if (!keyStr.startsWith('sessions-') || keyStr.endsWith('GlobalMetadata')) return;

        const buf = Buffer.isBuffer(value) ? value : Buffer.from(value);
        try {
          const specifics = parseProto(buf);
          const sessionTag = specifics[1] ? specifics[1][0].toString('utf8') : null;
          if (!sessionTag) return;

          if (specifics[2] && specifics[2][0]) {
            // Header entry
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
            // Tab entry
            if (!tabsBySession[sessionTag]) tabsBySession[sessionTag] = [];
            const tab = parseProto(specifics[3][0]);
            const tabId = tab[1] ? tab[1][0] : null;
            if (tabId === null || !tab[7] || tab[7].length === 0) return;

            const navIndex = (tab[4] && tab[4][0] !== undefined) ? tab[4][0] : tab[7].length - 1;
            const navBuf = tab[7][Math.min(navIndex, tab[7].length - 1)];
            const nav = parseProto(navBuf);
            const url   = nav[2] ? nav[2][0].toString('utf8') : '';
            const title = nav[4] ? nav[4][0].toString('utf8') : '';

            if (!url || url.startsWith('chrome-')) return;
            tabsBySession[sessionTag].push({ tabId, url, title });
          }
        } catch (e) {
          process.stderr.write(`[warn] malformed entry ${keyStr.slice(0, 60)}: ${e.message}\n`);
        }
      })
      .on('end', () => { if (done) return; done = true; db.close(() => resolve({ headers, tabsBySession })); })
      .on('error', fail);
  });
}

// --- Core logic ---

async function loadTabs(userDataDir, profile) {
  const profilePath = path.join(userDataDir, profile);
  if (!fs.existsSync(profilePath)) {
    throw new Error(`Profile not found: ${profilePath}`);
  }

  const syncDbPath = path.join(profilePath, 'Sync Data/LevelDB');
  if (!fs.existsSync(syncDbPath)) {
    throw new Error(`No sync database found in profile: ${profile}`);
  }

  const { headers, tabsBySession } = await extractSessionData(syncDbPath);

  // url → { title: string, devices: Set<string> }
  const allTabs = new Map();
  const knownDevices = new Set();

  for (const [sessionTag, sessionTabs] of Object.entries(tabsBySession)) {
    const header = headers[sessionTag];
    if (!header || header.openTabIds.size === 0) continue;

    const deviceLabel = header.deviceName || sessionTag.slice(0, 12);
    knownDevices.add(deviceLabel);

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

  return { allTabs, knownDevices };
}

// --- CLI ---

const program = new Command();

program
  .name('chrome-open-tabs')
  .description([
    'List open tabs from Chrome sync database.',
    '',
    'Hierarchy: --user-data → --profile → --device',
    'Defaults:  Chrome     → Default   → all devices',
  ].join('\n'))
  .version('1.0.0')
  .option('--user-data <path>', 'path to Chrome User Data dir', DEFAULT_USER_DATA)
  .option('--profile <name>',   'profile folder name (e.g. "Profile 1")', DEFAULT_PROFILE)
  .option('--device <name>',    'filter tabs to one device (default: all)')
  .option('--json',             'output as JSON');

// Default action: list tabs
program.action(async () => {
  const { userData: userDataDir, profile, device: deviceFilter, json } = program.opts();
  try {
    const { allTabs, knownDevices } = await loadTabs(userDataDir, profile);

    if (deviceFilter && !knownDevices.has(deviceFilter)) {
      console.error(`Device not found: "${deviceFilter}"`);
      console.error(`Known devices: ${[...knownDevices].sort().join(', ') || '(none)'}`);
      process.exit(1);
    }

    const filtered = deviceFilter
      ? [...allTabs.entries()].filter(([, { devices }]) => devices.has(deviceFilter))
      : [...allTabs.entries()];

    if (json) {
      const out = filtered.map(([url, { title, devices }]) => {
        const entry = { url, title: title || '' };
        if (!deviceFilter) entry.devices = [...devices].sort();
        return entry;
      });
      console.log(JSON.stringify(out, null, 2));
    } else if (filtered.length === 0) {
      console.log(deviceFilter ? `No open tabs for device "${deviceFilter}".` : 'No open tabs found.');
    } else {
      let idx = 1;
      for (const [url, { title, devices }] of filtered) {
        const label = deviceFilter ? '' : ` [${[...devices].sort().join(', ')}]`;
        console.log(`${idx++}. ${title || '(no title)'}${label}`);
        console.log(`   ${url}`);
        console.log();
      }
    }
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
});

// Subcommand: devices
program
  .command('devices')
  .description('List synced devices that have open tabs')
  .action(async () => {
    const { userData: userDataDir, profile, json } = program.opts();
    try {
      const { knownDevices } = await loadTabs(userDataDir, profile);
      const devices = [...knownDevices].sort();
      if (json) {
        console.log(JSON.stringify(devices));
      } else if (devices.length === 0) {
        console.log('No devices found.');
      } else {
        devices.forEach(d => console.log(d));
      }
    } catch (err) {
      console.error(err.message);
      process.exit(1);
    }
  });

program.parse(process.argv);
