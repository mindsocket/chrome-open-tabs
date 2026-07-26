'use strict';

/**
 * Browser + profile discovery.
 *
 * A "browser" is a known Chromium-family install with a User Data dir.
 * A "profile" is a directory inside it (Chromium) or a space (Arc).
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const HOME = os.homedir();
const PLATFORM = os.platform();

// Per-platform User Data locations, relative to the platform's app-data root.
const REGISTRY = {
  chrome: {
    name: 'Google Chrome',
    kind: 'chromium',
    mac: 'Google/Chrome',
    linux: 'google-chrome',
    win: 'Google/Chrome/User Data',
  },
  chromium: {
    name: 'Chromium',
    kind: 'chromium',
    mac: 'Chromium',
    linux: 'chromium',
    win: 'Chromium/User Data',
  },
  brave: {
    name: 'Brave',
    kind: 'chromium',
    mac: 'BraveSoftware/Brave-Browser',
    linux: 'BraveSoftware/Brave-Browser',
    win: 'BraveSoftware/Brave-Browser/User Data',
  },
  edge: {
    name: 'Microsoft Edge',
    kind: 'chromium',
    mac: 'Microsoft Edge',
    linux: 'microsoft-edge',
    win: 'Microsoft/Edge/User Data',
  },
  vivaldi: {
    name: 'Vivaldi',
    kind: 'chromium',
    mac: 'Vivaldi',
    linux: 'vivaldi',
    win: 'Vivaldi/User Data',
  },
  opera: {
    name: 'Opera',
    kind: 'chromium',
    mac: 'com.operasoftware.Opera',
    linux: 'opera',
    win: 'Opera Software/Opera Stable',
  },
  arc: {
    name: 'Arc',
    kind: 'arc',
    mac: 'Arc/User Data',
    // Arc keeps open tabs outside the User Data dir, in its own sidebar store.
    macSidebar: 'Arc/StorableSidebar.json',
  },
};

function appDataRoot() {
  if (PLATFORM === 'win32') {
    return process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local');
  }
  if (PLATFORM === 'linux') {
    return process.env.XDG_CONFIG_HOME || path.join(HOME, '.config');
  }
  return path.join(HOME, 'Library/Application Support');
}

function platformKey() {
  if (PLATFORM === 'win32') return 'win';
  if (PLATFORM === 'linux') return 'linux';
  return 'mac';
}

function browserFromPath(userDataDir) {
  const resolved = path.resolve(expandHome(userDataDir));
  return {
    key: path.basename(resolved).toLowerCase().replace(/\s+/g, '-'),
    name: path.basename(resolved),
    kind: 'chromium',
    userDataDir: resolved,
  };
}

function expandHome(p) {
  return p.startsWith('~') ? path.join(HOME, p.slice(1)) : p;
}

/** Every browser we know about that is actually installed on this machine. */
function detectBrowsers() {
  const root = appDataRoot();
  const key = platformKey();
  const found = [];

  for (const [browserKey, spec] of Object.entries(REGISTRY)) {
    const rel = spec[key];
    if (!rel) continue;
    const userDataDir = path.join(root, rel);
    if (!isInstalled(userDataDir)) continue;

    const browser = { key: browserKey, name: spec.name, kind: spec.kind, userDataDir };
    if (spec.kind === 'arc') {
      const sidebar = path.join(root, spec.macSidebar);
      if (!fs.existsSync(sidebar)) continue;
      browser.sidebarPath = sidebar;
    }
    found.push(browser);
  }

  return found;
}

// A leftover dir with only NativeMessagingHosts is not an install — require
// browser state (Local State, or at least one profile dir).
function isInstalled(userDataDir) {
  if (!fs.existsSync(userDataDir)) return false;
  if (fs.existsSync(path.join(userDataDir, 'Local State'))) return true;
  return profileDirs(userDataDir).length > 0;
}

function profileDirs(userDataDir) {
  if (!fs.existsSync(userDataDir)) return [];
  return fs.readdirSync(userDataDir, { withFileTypes: true })
    .filter(e => e.isDirectory() && (e.name === 'Default' || /^Profile \d+$/.test(e.name)))
    .map(e => e.name)
    .sort();
}

/**
 * Profiles for a browser: { dir, name, account, path, space? }
 * `dir` is the folder name (the stable identifier), `name` the display name.
 */
function listProfiles(browser) {
  if (browser.kind === 'arc') return arcProfiles(browser);
  return chromiumProfiles(browser);
}

function chromiumProfiles(browser) {
  const info = readLocalStateProfiles(browser.userDataDir);
  const dirs = new Set([...profileDirs(browser.userDataDir), ...Object.keys(info)]);

  return [...dirs]
    .filter(dir => fs.existsSync(path.join(browser.userDataDir, dir)))
    .sort(profileDirOrder)
    .map(dir => ({
      dir,
      name: (info[dir] && info[dir].name) || dir,
      account: (info[dir] && info[dir].user_name) || null,
      path: path.join(browser.userDataDir, dir),
    }));
}

function profileDirOrder(a, b) {
  if (a === 'Default') return -1;
  if (b === 'Default') return 1;
  return a.localeCompare(b, undefined, { numeric: true });
}

function readLocalStateProfiles(userDataDir) {
  const localState = path.join(userDataDir, 'Local State');
  if (!fs.existsSync(localState)) return {};
  const state = JSON.parse(fs.readFileSync(localState, 'utf8'));
  return (state.profile && state.profile.info_cache) || {};
}

/**
 * Arc spaces stand in for profiles. Each space names the User Data profile dir
 * it renders in ({default: true} → Default, or an explicit directoryBasename).
 */
function arcProfiles(browser) {
  const { listSpaces } = require('./arc-reader.js');
  return listSpaces(browser.sidebarPath).map(space => ({
    dir: space.profileDir,
    name: space.title || space.profileDir,
    account: null,
    path: path.join(browser.userDataDir, space.profileDir),
    space: space.id,
  }));
}

/** Case-insensitive match on folder name, display name, or account email. */
function profileMatches(profile, filter) {
  const needle = filter.toLowerCase();
  return [profile.dir, profile.name, profile.account]
    .filter(Boolean)
    .some(v => v.toLowerCase() === needle);
}

function browserMatches(browser, filter) {
  const needle = filter.toLowerCase();
  return browser.key === needle || browser.name.toLowerCase() === needle;
}

/**
 * Resolve --browser to one or more browsers. A path is taken literally so
 * unlisted Chromium forks still work.
 */
function resolveBrowsers(filter) {
  const all = detectBrowsers();
  if (!filter) return all;

  if (filter.includes('/') || filter.includes(path.sep)) {
    const userDataDir = path.resolve(expandHome(filter));
    if (!fs.existsSync(userDataDir)) {
      throw new Error(`No such User Data dir: ${userDataDir}`);
    }
    const detected = all.find(b => path.resolve(b.userDataDir) === userDataDir);
    return [detected || browserFromPath(userDataDir)];
  }

  const matched = all.filter(b => browserMatches(b, filter));
  if (matched.length === 0) {
    const known = all.map(b => b.key).join(', ') || '(none detected)';
    throw new Error(`Browser not found: "${filter}". Detected: ${known}`);
  }
  return matched;
}

/**
 * Resolve --profile across the given browsers, as [{ browser, profile }].
 * A path is taken literally, so profiles outside the standard locations work.
 */
function resolveProfiles(browsers, filter) {
  if (filter && (filter.includes('/') || filter.includes(path.sep))) {
    return [profileFromPath(filter, browsers)];
  }

  const pairs = [];
  for (const browser of browsers) {
    for (const profile of listProfiles(browser)) {
      if (!filter || profileMatches(profile, filter)) pairs.push({ browser, profile });
    }
  }

  if (filter && pairs.length === 0) {
    const known = browsers
      .flatMap(b => listProfiles(b).map(p => `${b.key}/${p.dir} ("${p.name}")`))
      .join(', ') || '(none)';
    throw new Error(`Profile not found: "${filter}". Available: ${known}`);
  }
  return pairs;
}

// An explicit profile path implies its browser: the parent dir is the User Data
// dir, so reuse the detected browser it belongs to when we recognise it.
function profileFromPath(filter, browsers) {
  const profilePath = path.resolve(expandHome(filter));
  if (!fs.existsSync(profilePath)) {
    throw new Error(`No such profile dir: ${profilePath}`);
  }

  const userDataDir = path.dirname(profilePath);
  const browser = browsers.find(b => path.resolve(b.userDataDir) === userDataDir)
    || browserFromPath(userDataDir);

  const dir = path.basename(profilePath);
  const info = readLocalStateProfiles(userDataDir)[dir];
  const profile = {
    dir,
    name: (info && info.name) || dir,
    account: (info && info.user_name) || null,
    path: profilePath,
  };
  return { browser, profile };
}

module.exports = { detectBrowsers, listProfiles, resolveBrowsers, resolveProfiles };
