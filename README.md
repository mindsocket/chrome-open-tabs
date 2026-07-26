# chrome-open-tabs

Read open browser tabs from Chrome and other Chromium browsers (Brave, Edge, Vivaldi, Opera, Arc).

## Install

```bash
npm install -g @mindsocket/chrome-open-tabs
```

## Usage

```
chrome-open-tabs [options] [command]

Commands:
  tabs [options]      list open tabs (default — bare invocation runs this)
  discover [options]  show the browser → profile → device hierarchy

Targeting options (both commands):
  -b, --browser <name|path>  browser name (chrome, brave, arc, edge, …) or a User Data path
  -p, --profile <name|path>  profile folder, display name, account email, or a profile path
  --json                     output as JSON

tabs:
  -d, --device <name>        only tabs from this synced device
  --pinned                   include Arc pinned tabs

discover:
  --counts                   read each tab store to add devices and tab counts (slower)
```

Omitting `--browser`/`--profile` targets everything detected, so `chrome-open-tabs`
lists tabs across all browsers and profiles.

### Discover what's available

```bash
$ chrome-open-tabs discover
chrome  (Google Chrome)  ~/Library/Application Support/Google/Chrome
  Default    "Work"      work@example.com
  Profile 1  "Personal"  personal@example.com

$ chrome-open-tabs discover --counts
  Profile 1  "Personal"  personal@example.com
      73 unique tabs via sync-data, updated 1h ago
        Laptop: 70 tabs (synced 1h ago)
        Phone: 71 tabs (synced 13h ago)
```

Sync ages tell you how much to trust the result — a device that last synced days
ago is showing you days-old tabs.

`tabs` prints the same breakdown to stderr, so both commands agree on what was
read. Note the per-device counts overlap: a tab open on both the laptop and the
phone is counted under each, so they can add up to more than the profile total,
which counts unique URLs.

### Then list tabs

```bash
chrome-open-tabs -p Personal                    # match by display name
chrome-open-tabs -b chrome -p "Profile 1" --json
chrome-open-tabs -p Personal -d Phone           # just that device's tabs
```

## Using with AI agents

A `SKILL.md` is included in `skills/chrome-open-tabs/` for use with Claude Code,
Openclaw, and other skill-based AI agents. Copy the `skills/chrome-open-tabs/`
directory into your agent's skills folder to give it access to your open tabs.

## Notes

- The read mode is reported on stderr per profile:
  - `sync-data` — Chrome/Brave sync LevelDB; covers all synced devices
  - `session-files` — local SNSS session file; used when there's no sync data or
    the browser holds the sync DB open. Local tabs only, no device info
  - `arc-sidebar` — Arc's `StorableSidebar.json`. Local tabs only; Arc spaces are
    surfaced as profiles, and pinned tabs are excluded unless `--pinned`
- `--device` needs sync data, so a device filter only matches profiles read in
  `sync-data` mode
- Sync data is a snapshot from the browser's last run. If a synced device is
  missing, or its sync age is stale, open that browser once to let it sync,
  then re-read
- Sync ages come from each device's `last_updated_timestamp` in the sync
  database. For `session-files` and `arc-sidebar` there's no sync metadata, so
  the age is the source file's mtime instead. JSON reports `lastSynced` as ISO
  timestamps, per device and per profile
