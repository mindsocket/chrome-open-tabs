#!/usr/bin/env node

'use strict';

const { Command } = require('commander');

// A fixture swaps only where the data comes from; everything downstream —
// targeting, --device filtering, staleness, rendering — stays the real path.
// Lazy so the published package (which ships neither the fixture nor the
// scenarios) never evaluates the eval code.
const useFixture = Boolean(process.env.CHROME_OPEN_TABS_FIXTURE);
const { resolveBrowsers, resolveProfiles } = useFixture
  ? require('./evals/fixture.js')
  : require('./lib/browsers.js');
const { readProfileTabs } = useFixture
  ? require('./evals/fixture.js')
  : require('./lib/read-tabs.js');

/** Read every targeted profile, tolerating profiles with no readable tab store. */
async function readTargets(opts) {
  const browsers = resolveBrowsers(opts.browser);
  const targets = resolveProfiles(browsers, opts.profile);

  const sources = [];
  for (const { browser, profile } of targets) {
    try {
      const result = await readProfileTabs(browser, profile, { includePinned: opts.pinned });
      sources.push({ browser, profile, ...result });
    } catch (err) {
      sources.push({ browser, profile, error: err.message, allTabs: new Map(), knownDevices: new Set() });
    }
  }
  return sources;
}

function plural(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** Compact relative age, e.g. "4m ago", "3d ago". */
function ago(timestampMs) {
  if (!timestampMs) return null;
  const seconds = Math.max(0, (Date.now() - timestampMs) / 1000);
  const units = [['d', 86400], ['h', 3600], ['m', 60]];
  for (const [suffix, size] of units) {
    if (seconds >= size) return `${Math.floor(seconds / size)}${suffix} ago`;
  }
  return 'just now';
}

/** The most recent sync across a profile's devices — how current the read is. */
function freshest(syncTimes) {
  const times = [...(syncTimes || new Map()).values()].filter(Boolean);
  return times.length ? Math.max(...times) : null;
}

function matchesDevice(devices, filter) {
  const needle = filter.toLowerCase();
  return [...devices].some(d => d.toLowerCase() === needle);
}

/** Merge per-profile reads into one url → { title, browsers, profiles, devices } map. */
function mergeTabs(sources, deviceFilter) {
  const merged = new Map();

  for (const source of sources) {
    for (const [url, { title, devices }] of source.allTabs) {
      if (deviceFilter && !matchesDevice(devices, deviceFilter)) continue;

      if (!merged.has(url)) {
        merged.set(url, { title: title || '', browsers: new Set(), profiles: new Set(), devices: new Set() });
      }
      const entry = merged.get(url);
      if (!entry.title && title) entry.title = title;
      entry.browsers.add(source.browser.key);
      entry.profiles.add(`${source.browser.key}/${source.profile.dir}`);
      for (const device of devices) {
        if (!deviceFilter || device.toLowerCase() === deviceFilter.toLowerCase()) entry.devices.add(device);
      }
    }
  }
  return merged;
}

function knownDeviceNames(sources) {
  const names = new Set();
  for (const source of sources) for (const d of source.knownDevices) names.add(d);
  return [...names].sort();
}

const program = new Command();

program
  .name('chrome-open-tabs')
  .description('List open tabs from Chrome and other Chromium browsers')
  .version('2.0.0');

// Shared targeting options, applied to every subcommand.
function withTargeting(command) {
  return command
    .option('-b, --browser <name|path>', 'browser name (chrome, brave, arc, …) or User Data path')
    .option('-p, --profile <name|path>', 'profile folder, display name, account email, or path')
    .option('--json', 'output as JSON');
}

withTargeting(program.command('tabs', { isDefault: true }))
  .description('List open tabs (default command)')
  .option('-d, --device <name>', 'only tabs from this synced device')
  .option('--pinned', 'include Arc pinned tabs')
  .action(async opts => {
    const sources = await readTargets(opts);

    if (opts.device) {
      const known = knownDeviceNames(sources);
      if (!known.some(d => d.toLowerCase() === opts.device.toLowerCase())) {
        // A locked profile has no device info at all, so "not found" would be
        // misleading — the device list itself is what's missing.
        const locked = sources.filter(s => s.locked).map(s => s.browser.name);
        const hint = locked.length
          ? ` — ${[...new Set(locked)].join(', ')} is running, so its synced devices can't be read. Close it and retry.`
          : '';
        throw new Error(`Device not found: "${opts.device}". Known devices: ${known.join(', ') || '(none)'}${hint}`);
      }
    }

    const merged = mergeTabs(sources, opts.device);
    const showProfile = sources.filter(s => s.allTabs.size > 0).length > 1;
    const showDevice = !opts.device && knownDeviceNames(sources).length > 1;

    if (opts.json) {
      console.log(JSON.stringify({
        sources: sources.map(s => ({
          browser: s.browser.key,
          profile: s.profile.dir,
          profileName: s.profile.name,
          account: s.profile.account || null,
          mode: s.mode || null,
          note: s.reason || null,
          // Locked means "synced devices are unreadable right now", which is not
          // the same as having none — callers need to tell those apart.
          locked: Boolean(s.locked),
          devices: [...s.knownDevices].sort().map(name => ({
            name,
            lastSynced: s.syncTimes && s.syncTimes.get(name)
              ? new Date(s.syncTimes.get(name)).toISOString()
              : null,
          })),
          tabCount: s.allTabs.size,
          error: s.error || null,
        })),
        tabs: [...merged].map(([url, t]) => ({
          url,
          title: t.title,
          browsers: [...t.browsers].sort(),
          profiles: [...t.profiles].sort(),
          devices: [...t.devices].sort(),
        })),
      }, null, 2));
      return;
    }

    for (const source of sources) {
      const label = `${source.browser.key}/${source.profile.dir}`;
      if (source.error) {
        console.log(`[${label}] error: ${source.error}`);
        continue;
      }
      const fresh = ago(freshest(source.syncTimes));
      const age = fresh ? `, updated ${fresh}` : '';
      // "unique" only where a breakdown follows, since device counts overlap.
      const multiDevice = source.knownDevices.size > 1;
      const total = multiDevice
        ? `${plural(source.allTabs.size, 'unique tab')}`
        : plural(source.allTabs.size, 'tab');
      console.log(`[${label}] ${source.mode} — ${source.reason} (${total}${age})`);

      // Same per-device breakdown discover gives, so the two agree.
      if (multiDevice) {
        for (const device of [...source.knownDevices].sort()) {
          const count = [...source.allTabs.values()].filter(t => t.devices.has(device)).length;
          const seen = ago(source.syncTimes && source.syncTimes.get(device));
          const shown = opts.device && device.toLowerCase() === opts.device.toLowerCase() ? '  ← listed' : '';
          console.log(`    ${device}: ${plural(count, 'tab')}${seen ? ` (synced ${seen})` : ''}${shown}`);
        }
      }
    }
    console.log();

    if (merged.size === 0) {
      console.log('No open tabs found.');
      return;
    }

    let index = 1;
    for (const [url, t] of merged) {
      const tags = [
        ...(showProfile ? [...t.profiles].sort() : []),
        ...(showDevice ? [...t.devices].sort() : []),
      ];
      const suffix = tags.length ? ` [${tags.join(', ')}]` : '';
      console.log(`${index++}. ${t.title || '(no title)'}${suffix}`);
      console.log(`   ${url}`);
      console.log();
    }
  });

withTargeting(program.command('discover'))
  .description('Show browsers, profiles and (with --counts) devices and tab counts')
  .option('--counts', 'read each tab store to add devices and tab counts (slower)')
  .action(async opts => {
    const browsers = resolveBrowsers(opts.browser);
    const targets = resolveProfiles(browsers, opts.profile);

    const tree = [];
    for (const browser of browsers) {
      const profiles = targets.filter(t => t.browser.key === browser.key).map(t => t.profile);
      if (profiles.length === 0) continue;

      const entries = [];
      for (const profile of profiles) {
        const entry = {
          dir: profile.dir,
          name: profile.name,
          account: profile.account || null,
          path: profile.path,
        };
        if (opts.counts) {
          try {
            const { allTabs, knownDevices, mode, reason, locked, syncTimes } = await readProfileTabs(browser, profile);
            entry.mode = mode;
            entry.note = reason;
            entry.locked = Boolean(locked);
            entry.tabCount = allTabs.size;
            entry.lastSynced = freshest(syncTimes) ? new Date(freshest(syncTimes)).toISOString() : null;
            entry.devices = [...knownDevices].sort().map(device => ({
              name: device,
              tabCount: [...allTabs.values()].filter(t => t.devices.has(device)).length,
              lastSynced: syncTimes && syncTimes.get(device)
                ? new Date(syncTimes.get(device)).toISOString()
                : null,
            }));
          } catch (err) {
            entry.error = err.message;
          }
        }
        entries.push(entry);
      }
      tree.push({
        browser: browser.key,
        name: browser.name,
        kind: browser.kind,
        userDataDir: browser.userDataDir,
        profiles: entries,
      });
    }

    if (opts.json) {
      console.log(JSON.stringify(tree, null, 2));
      return;
    }

    for (const browser of tree) {
      console.log(`${browser.browser}  (${browser.name})  ${browser.userDataDir}`);
      for (const profile of browser.profiles) {
        const bits = [profile.dir.padEnd(9), `"${profile.name}"`];
        if (profile.account) bits.push(profile.account);
        console.log(`  ${bits.join('  ')}`);
        if (profile.error) console.log(`      unreadable: ${profile.error}`);
        else if (profile.devices) {
          const age = ago(Date.parse(profile.lastSynced));
          const total = profile.devices.length > 1
            ? plural(profile.tabCount, 'unique tab')
            : plural(profile.tabCount, 'tab');
          console.log(`      ${total} via ${profile.mode}${age ? `, updated ${age}` : ''}`);
          // Say why we're on the degraded reader, or the missing synced devices
          // look like they simply don't exist.
          if (profile.locked) {
            console.log(`      ${browser.name} is running, so sync data is locked — close it to see synced devices`);
          } else if (profile.mode === 'session-files') {
            console.log(`      ${profile.note}`);
          }
          if (profile.devices.length > 1 || profile.mode === 'sync-data') {
            for (const device of profile.devices) {
              const seen = ago(Date.parse(device.lastSynced));
              console.log(`        ${device.name}: ${plural(device.tabCount, 'tab')}${seen ? ` (synced ${seen})` : ''}`);
            }
          }
        }
      }
      console.log();
    }

    if (!opts.counts) {
      console.log('Tip: add --counts for devices and tab counts.');
    }
  });

program.parseAsync(process.argv).catch(err => {
  console.error(err.message);
  process.exit(1);
});
