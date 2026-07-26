'use strict';

/**
 * Fixture-backed stand-ins for browser discovery and tab reading.
 *
 * Real output is machine-specific — it depends on which browsers are installed,
 * which are running, and when each device last synced — so the interesting
 * states (a locked database, a device that synced overnight, a profile that
 * fails to read) can't be produced on demand. Pointing
 * CHROME_OPEN_TABS_FIXTURE at a scenario file swaps the disk for canned data
 * while leaving targeting, filtering, staleness maths and rendering on the real
 * code path, so a scenario can't drift into describing output the tool no
 * longer produces.
 *
 * Scenario shape: see evals/scenarios/ for worked examples.
 */

const fs = require('fs');
const path = require('path');

const ENV_VAR = 'CHROME_OPEN_TABS_FIXTURE';

function active() {
  return Boolean(process.env[ENV_VAR]);
}

function load() {
  const file = path.resolve(process.env[ENV_VAR]);
  if (!fs.existsSync(file)) {
    throw new Error(`No such fixture: ${file} (from ${ENV_VAR})`);
  }
  const scenario = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(scenario.browsers)) {
    throw new Error(`Fixture ${file} has no "browsers" array`);
  }
  return scenario;
}

function browsersOf(scenario) {
  return scenario.browsers.map(b => ({
    key: b.key,
    name: b.name || b.key,
    kind: b.kind || 'chromium',
    userDataDir: b.userDataDir || `/fixture/${b.key}`,
    profiles: b.profiles || [],
  }));
}

/** Ages are relative so a scenario stays meaningful whenever it is run. */
function syncedAt(device) {
  if (device.syncedMinutesAgo === undefined || device.syncedMinutesAgo === null) return null;
  return Date.now() - device.syncedMinutesAgo * 60 * 1000;
}

// Mirrors the real matcher: folder name, display name, or account email.
function profileMatches(profile, filter) {
  const needle = filter.toLowerCase();
  return [profile.dir, profile.name, profile.account]
    .filter(Boolean)
    .some(v => v.toLowerCase() === needle);
}

function resolveBrowsers(filter) {
  const all = browsersOf(load());
  if (!filter) return all;

  const matched = all.filter(b =>
    b.key === filter.toLowerCase() || b.name.toLowerCase() === filter.toLowerCase());
  if (matched.length === 0) {
    const known = all.map(b => b.key).join(', ') || '(none detected)';
    throw new Error(`Browser not found: "${filter}". Detected: ${known}`);
  }
  return matched;
}

function resolveProfiles(browsers, filter) {
  const pairs = [];
  for (const browser of browsers) {
    for (const profile of browser.profiles) {
      if (!filter || profileMatches(profile, filter)) {
        pairs.push({
          browser,
          profile: {
            dir: profile.dir,
            name: profile.name || profile.dir,
            account: profile.account || null,
            path: `${browser.userDataDir}/${profile.dir}`,
            fixture: profile,
          },
        });
      }
    }
  }

  if (filter && pairs.length === 0) {
    const known = browsers
      .flatMap(b => b.profiles.map(p => `${b.key}/${p.dir} ("${p.name || p.dir}")`))
      .join(', ') || '(none)';
    throw new Error(`Profile not found: "${filter}". Available: ${known}`);
  }
  return pairs;
}

async function readProfileTabs(_browser, profile) {
  const spec = profile.fixture;

  // A profile that fails to read is reported per-profile rather than aborting
  // the run, so scenarios need to be able to produce that.
  if (spec.error) throw new Error(spec.error);

  const devices = spec.devices || [];
  const knownDevices = new Set(devices.map(d => d.name));
  const syncTimes = new Map();
  for (const device of devices) {
    const at = syncedAt(device);
    if (at) syncTimes.set(device.name, at);
  }

  const allTabs = new Map();
  for (const tab of spec.tabs || []) {
    allTabs.set(tab.url, {
      title: tab.title || '',
      devices: new Set(tab.devices || [...knownDevices]),
    });
  }

  return {
    allTabs,
    knownDevices,
    syncTimes,
    mode: spec.mode || 'sync-data',
    reason: spec.reason || 'sync database',
    locked: Boolean(spec.locked),
  };
}

module.exports = { active, resolveBrowsers, resolveProfiles, readProfileTabs, ENV_VAR };
