# chrome-open-tabs

CLI tool to read open tabs from Chrome sync database. CommonJS, Node/Bun, no build step.

## Structure

- `index.js` — full implementation (protobuf parser, LevelDB reader, Commander CLI)
- `skills/chrome-open-tabs` — Skill for AI agent usage. Follow Claude and Openclaw skill format

## Key design decisions

- CommonJS (`require`), not ESM — leveldown compatibility
- Single file — no src/ split needed at this scale
- `--user-data` / `--profile` / `--device` hierarchy: browser → profile → device
- Reads LevelDB directly (no Chrome process needed, but DB must not be locked)

## Running

```bash
node index.js --profile "Profile 1" --json
bun index.js --profile "Profile 1" --json
```

## Proto layout (confirmed from data)

SessionSpecifics → field 1: session_tag, field 2: SessionHeader, field 3: SessionTab
SessionHeader → field 2: SessionWindow[], field 3: device_name
SessionWindow → field 4: open_tab_ids[]
SessionTab → field 1: tab_id, field 4: nav_index, field 7: TabNavigation[]
TabNavigation → field 2: virtual_url, field 4: title
