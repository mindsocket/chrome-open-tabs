# chrome-open-tabs

CLI tool to read open tabs from Chrome and other Chromium browsers. CommonJS, Node/Bun, no build step.

## Structure

- `index.js` — CLI entry point (`tabs` default command, `discover`) and output
- `lib/browsers.js` — browser/profile detection and `--browser`/`--profile` resolution
- `lib/read-tabs.js` — picks the reader for a profile and reports the mode
- `lib/sync-data-reader.js` — LevelDB/protobuf reader for the sync database
- `lib/session-reader.js` — SNSS session file reader (Chromium Pickle format)
- `lib/arc-reader.js` — Arc `StorableSidebar.json` reader
- `skills/chrome-open-tabs/SKILL.md` — Skill for AI agent usage, keep aligned with tool
- `docs/formats.md` — storage format reference; read when changing a reader

## Key design decisions

- CommonJS (`require`), not ESM — leveldown compatibility
- Two commands, because discovery and listing are different jobs: `discover`
  (structure; `--counts` opts into the expensive tab-store reads) and `tabs`
- Targeting is `--browser` → `--profile` → `--device`, all optional; omitting one
  targets everything at that level. Both `--browser` and `--profile` accept a
  name or a path, so custom installs work without a separate option
- Profiles match on folder name, `Local State` display name, or account email
- Per-profile reader choice: Arc → sidebar; else sync LevelDB if present,
  falling back to session files when it's locked (browser running)
- A profile that fails to read is reported in `sources`, not fatal — but an
  unmatched `--browser`/`--profile`/`--device` is an error listing the valid values
- Profile/device tags on tabs are suppressed when there's only one of them
- Multi-device totals count unique URLs and say "unique"; per-device counts
  overlap, so they can sum to more than the total

## Traps

- classic-level reports a locked DB as a generic "Database failed to open" with
  the real reason (`LEVEL_LOCKED`) buried in `err.cause`. Lock detection walks
  the cause chain and must keep doing so, or the session-files fallback breaks
  silently and running browsers look empty
- Sync data is only written while that browser runs, so a closed browser holds a
  stale snapshot and may be missing synced devices entirely. This is why every
  read reports a sync age — a stale snapshot is indistinguishable from a correct
  one otherwise. Never conclude a browser lacks sync support from one read
- Sync ages come from per-device `last_updated_timestamp`; the local modes have
  no such metadata and fall back to the source file's mtime
- Reading opens LevelDB read-write (no read-only mode in classic-level), which
  rewrites the DB's manifest. Harmless, but it means mtimes there prove nothing

## Running

```bash
node index.js discover --counts
node index.js -p "Profile 1" --json
bun index.js -b arc
```

## Testing against real data

Output is machine-specific, so there are no fixtures. Verify against whatever
browsers are installed, and check both states: browser closed (sync-data) and
running (session-files fallback).
