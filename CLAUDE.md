# chrome-open-tabs

CLI tool to read open tabs from Chrome and other Chromium browsers. CommonJS, Node/Bun, no build step.

## Structure

- `index.js` — CLI entry point and orchestration
- `lib/sync-data-reader.js` — LevelDB/protobuf reader for Chrome sync database
- `lib/session-reader.js` — SNSS session file reader (Chromium Pickle format)
- `skills/chrome-open-tabs/SKILL.md` — Skill for AI agent usage

## Key design decisions

- CommonJS (`require`), not ESM — leveldown compatibility
- `--user-data` / `--profile` / `--device` hierarchy: browser → profile → device
- Mode selection based on `Sync Data/LevelDB` presence — only known to work for Chrome
- Sync data locked (browser running) or unavailable (eg other Chromium browser without sync) → falls back to session files with warning; `--device`/`devices` error instead of degrading silently
- Device column suppressed when only one device or using session files

## Running

```bash
node index.js --profile "Profile 1" --json
bun index.js --profile "Profile 1" --json
```

## Sync data proto layout (confirmed from data)

SessionSpecifics → field 1: session_tag, field 2: SessionHeader, field 3: SessionTab
SessionHeader → field 2: SessionWindow[], field 3: device_name
SessionWindow → field 4: open_tab_ids[]
SessionTab → field 1: tab_id, field 4: nav_index, field 7: TabNavigation[]
TabNavigation → field 2: virtual_url, field 4: title

## Session file format (SNSS + Chrome Pickle)

Command 0: SetTabWindow — byte offset 5 = tab_id (uint32), marks tab as open in a window
Command 6: UpdateTabNavigation — Chrome Pickle payload: tab_id (int32), nav_index (int32), url (UTF-8 str), title (UTF-16-LE str16)
Most recent Session_* file used; tabs filtered to those assigned to a window.