# chrome-tabs

Read open browser tabs from Chrome's sync database.

## Install

```bash
cd ~/src/chrome-tabs && npm install   # or bun install
```

Add to PATH, or run directly with `node ~/src/chrome-tabs/index.js`.

## Usage

```
chrome-tabs [options] [command]

Options:
  --user-data <path>  path to browser User Data dir  [Chrome default]
  --profile <name>    profile folder name             [Default]
  --device <name>     filter tabs to one device       [all]
  --json              output as JSON

Commands:
  devices             list synced devices with open tabs
```

**Hierarchy:** `--user-data` (browser) → `--profile` → `--device`

## Examples

```bash
# Discover which profile has your sync data
chrome-tabs --profile "Profile 1" devices

# All tabs, all devices (JSON)
chrome-tabs --profile "Profile 1" --json

# Phone tabs only
chrome-tabs --profile "Profile 1" --device "Pixel 9a" --json
```

## Notes

- Chrome must not be running when you read from its active profile (DB lock)
- Tabs are filtered to currently open only

## How it works

Reads LevelDB from `<User Data>/<Profile>/Sync Data/LevelDB/` and decodes
Chrome's `SessionSpecifics` protobuf directly — no Chrome process needed.
