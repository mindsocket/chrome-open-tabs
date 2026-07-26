---
name: chrome-open-tabs
description: Read currently open browser tabs from Chrome or other Chromium browsers (Brave, Arc, Edge, etc.). Use when you need to know what URLs the user has open, or want to list tabs from a synced device (e.g. Chrome on their phone).
---

# chrome-open-tabs

Install once: `npm install -g @mindsocket/chrome-open-tabs`

Or one-off: `npx @mindsocket/chrome-open-tabs ...`

## Two commands

| Command | Purpose |
|---|---|
| `discover` | what browsers, profiles and devices exist |
| `tabs` (default) | the actual tab list |

Both take the same targeting options; omit them to target everything.

| Option | Meaning |
|---|---|
| `-b, --browser` | `chrome`, `brave`, `arc`, `edge`, … or a User Data path |
| `-p, --profile` | folder (`Profile 1`), display name (`Personal`), account email, or a path |
| `-d, --device` | synced device name (`tabs` only) |
| `--json` | machine-readable output |

## Workflow

```bash
# 1. What's here? (fast — structure only)
chrome-open-tabs discover

# 2. Tab counts and synced devices (opens each tab store)
chrome-open-tabs discover --counts --json

# 3. Tabs for a profile, or a single device
chrome-open-tabs -p Personal --json
chrome-open-tabs -p Personal -d Phone --json

# 4. Everything, everywhere
chrome-open-tabs --json
```

`tabs --json` returns `{ sources, tabs }` — `sources` records which profile was
read, in which mode, and any per-profile error; each tab carries the `browsers`,
`profiles` and `devices` it appeared in.

## Read modes (reported on stderr per profile)

- `sync-data` — sync LevelDB; covers all synced devices. Needed for `--device`
- `session-files` — local SNSS file; used when there's no sync data or the
  browser holds the DB open. Local tabs only, no device info
- `arc-sidebar` — Arc's own store. Local only; Arc spaces appear as profiles;
  pinned tabs excluded unless `--pinned`

## Stale sync data — always check the age

Every output carries a sync age; `--json` gives `lastSynced` ISO timestamps per
device and per profile. **Check it before trusting a tab list.**

```
Profile 1  "Personal"  personal@example.com
    73 unique tabs via sync-data, updated 1h ago
      Laptop: 70 tabs (synced 1h ago)
      Phone: 71 tabs (synced 13h ago)
```

`tabs` prints the same breakdown to stderr. Per-device counts overlap (a tab open
on two devices counts under both), so they can exceed the profile total, which
counts unique URLs.

Sync data is only as fresh as the last time that browser ran. A browser closed
for days holds an old snapshot — mobile devices may be missing from it entirely.
If a device you expect isn't listed, or its age is stale, have the user open that
browser, let it sync, then re-run. (Brave in particular: its local DB showed only
the desktop session until Brave was launched once.)

## Notes

- A missing/unreadable profile doesn't abort the run — it's reported in `sources`
- `--device` errors if no targeted profile knows that device, and lists the ones
  it does know
