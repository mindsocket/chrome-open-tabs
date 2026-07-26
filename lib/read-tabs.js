'use strict';

/**
 * One entry point for reading a profile's tabs, whichever store it uses.
 *
 * Chromium: sync LevelDB when present and readable (all synced devices),
 * otherwise the local SNSS session file. Arc: its sidebar store.
 */

const fs = require('fs');
const path = require('path');
const { readFromSyncData } = require('./sync-data-reader.js');
const { readFromSessionFiles } = require('./session-reader.js');
const { readFromArc } = require('./arc-reader.js');

async function readProfileTabs(browser, profile, { includePinned = false } = {}) {
  if (browser.kind === 'arc') {
    const result = readFromArc(browser.sidebarPath, { spaceId: profile.space, includePinned });
    return { ...result, mode: 'arc-sidebar', reason: 'Arc sidebar store — local tabs only' };
  }

  const syncDataPath = path.join(profile.path, 'Sync Data/LevelDB');

  if (fs.existsSync(syncDataPath)) {
    try {
      const result = await readFromSyncData(profile.path);
      return { ...result, mode: 'sync-data', reason: 'sync database' };
    } catch (err) {
      if (!err.locked) throw err;
      const result = await readFromSessionFiles(profile.path);
      return {
        ...result,
        mode: 'session-files',
        reason: 'browser running, sync data locked — local tabs only',
        locked: true,
      };
    }
  }

  const result = await readFromSessionFiles(profile.path);
  return { ...result, mode: 'session-files', reason: 'no sync database' };
}

module.exports = { readProfileTabs };
