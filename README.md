# chrome-open-tabs

Read open browser tabs from Chrome's sync database.

## Install

**Global install** (recommended for regular use):
```bash
npm install -g @mindsocket/chrome-open-tabs
```

**One-off via npx** (no install needed):
```bash
npx @mindsocket/chrome-open-tabs --profile "Profile 1" --json
```

**From source:**
```bash
npm install && npm link
```

## Usage

```
chrome-open-tabs [options] [command]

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
chrome-open-tabs --profile "Profile 1" devices

# All tabs, all devices (JSON)
chrome-open-tabs --profile "Profile 1" --json

# Phone tabs only
chrome-open-tabs --profile "Profile 1" --device "Pixel 9a" --json
```

## Notes

- Chrome must not be running when you read from its active profile (DB lock)
- Tabs are filtered to currently open only

## Using with AI agents

A `SKILL.md` is included in `skills/chrome-open-tabs/` for use with Claude Code,
Openclaw, and other skill-based AI agents. Copy the `skills/chrome-open-tabs/`
directory into your agent's skills folder to give it access to your open tabs.

## How it works

Reads LevelDB from `<User Data>/<Profile>/Sync Data/LevelDB/` and decodes
Chrome's `SessionSpecifics` protobuf directly — no Chrome process needed.

## Requirements

Depends on `leveldown`, which includes a native Node.js addon. Pre-built
binaries are included for macOS, Windows, and Linux (x64/arm64) so no build
tools are needed in most cases. If a pre-built binary isn't available for your
platform, npm will attempt to compile from source (requires Python and a C++
compiler).
