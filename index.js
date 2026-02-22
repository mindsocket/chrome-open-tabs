#!/usr/bin/env node

'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { Command } = require('commander');
const { readFromSyncData } = require('./lib/sync-data-reader.js');
const { readFromSessionFiles } = require('./lib/session-reader.js');

const DEFAULT_USER_DATA = os.platform() === 'win32'
  ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Google', 'Chrome', 'User Data')
  : path.join(os.homedir(), 'Library/Application Support/Google/Chrome');
const DEFAULT_PROFILE = 'Default';

async function readTabs(userDataDir, profile, deviceFilter = null) {
  const profilePath = path.join(userDataDir, profile);
  const syncDataPath = path.join(profilePath, 'Sync Data/LevelDB');

  if (fs.existsSync(syncDataPath)) {
    try {
      const result = await readFromSyncData(profilePath, deviceFilter);
      return { ...result, mode: 'sync-data', reason: 'sync database' };
    } catch (e) {
      if (e.locked && !deviceFilter) {
        const result = await readFromSessionFiles(profilePath);
        return { ...result, mode: 'session-files', reason: 'browser running — local tabs only, no device info' };
      }
      throw e;
    }
  }

  const result = await readFromSessionFiles(profilePath);
  return { ...result, mode: 'session-files', reason: 'no sync database' };
}

const program = new Command();

program
  .name('chrome-open-tabs')
  .description('List open tabs from Chrome and other Chromium browsers')
  .version('1.1.0')
  .option('--user-data <path>', 'path to browser User Data dir', DEFAULT_USER_DATA)
  .option('--profile <name>', 'profile folder name', DEFAULT_PROFILE)
  .option('--device <name>', 'filter tabs to one device (sync only)')
  .option('--json', 'output as JSON');

program.action(async () => {
  const { userData: userDataDir, profile, device: deviceFilter, json } = program.opts();
  try {
    const { allTabs, knownDevices, mode, reason } = await readTabs(userDataDir, profile, deviceFilter);

    console.error(`[${mode}] ${reason}`);

    if (deviceFilter && mode !== 'sync-data') {
      throw new Error('--device only works with sync data');
    }

    if (deviceFilter && !knownDevices.has(deviceFilter)) {
      console.error(`Device not found: "${deviceFilter}"`);
      console.error(`Known devices: ${[...knownDevices].sort().join(', ') || '(none)'}`);
      process.exit(1);
    }

    const filtered = deviceFilter
      ? [...allTabs.entries()].filter(([, { devices }]) => devices.has(deviceFilter))
      : [...allTabs.entries()];

    const showDevices = mode === 'sync-data' && !deviceFilter && knownDevices.size > 1;

    if (json) {
      const out = filtered.map(([url, { title, devices }]) => {
        const entry = { url, title: title || '' };
        if (showDevices) entry.devices = [...devices].sort();
        return entry;
      });
      console.log(JSON.stringify(out, null, 2));
    } else if (filtered.length === 0) {
      console.log('No open tabs found.');
    } else {
      let idx = 1;
      for (const [url, { title, devices }] of filtered) {
        const label = showDevices ? ` [${[...devices].sort().join(', ')}]` : '';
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

program
  .command('devices')
  .description('List synced devices (sync only)')
  .action(async () => {
    const { userData: userDataDir, profile } = program.opts();
    try {
      const { knownDevices, mode, reason } = await readTabs(userDataDir, profile);

      if (mode !== 'sync-data') {
        throw new Error('devices requires sync data — close the browser and try again');
      }

      console.error(`[${mode}] ${reason}`);
      [...knownDevices].sort().forEach(d => console.log(d));
    } catch (err) {
      console.error(err.message);
      process.exit(1);
    }
  });

program.parse(process.argv);
