---
name: chrome-tabs
description: Read currently open browser tabs from Chrome's sync database. Use when you need to know what URLs the user has open in Chrome, or want to list tabs from a synced device (e.g. their phone).
---

# chrome-tabs

CLI tool at `~/src/chrome-tabs/index.js`. Run with `node` or `bun`.

## Hierarchy

`--user-data` (browser) → `--profile` → `--device`

| Option | Default | Notes |
|---|---|---|
| `--user-data` | Chrome | override to read from a different Chrome-based installation |
| `--profile` | `Default` | Chrome's primary signed-in profile is usually `Profile 1` |
| `--device` | all | Filter to one synced device (phone, laptop, etc.) |

## Common workflow

```bash
# 1. Find which devices are synced on a profile
node ~/src/chrome-tabs/index.js --profile "Profile 1" devices --json
# → ["MacBook-Air", "Pixel 9a"]

# 2. Get tabs from a specific device (Default profile)
node ~/src/chrome-tabs/index.js --device "Pixel 9a" --json

# 3. Get all tabs across all devices (Default profile)
node ~/src/chrome-tabs/index.js --json
```

## Notes

- Chrome must not be running when reading its own active profile (DB locked). Use a different profile or close Chrome first (with user's blessing).
- Only works with Chrome's sync. Other Chromium based browsers are likely to return empty.
