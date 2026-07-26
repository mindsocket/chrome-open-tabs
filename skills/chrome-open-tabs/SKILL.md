---
name: chrome-open-tabs
description: Read browser tab URLs and titles from Chrome or other Chromium browsers (Brave, Arc, Edge, Vivaldi, Opera), including tabs synced from other devices. Use to determine what the user has open or is looking at — "what have I got open in Chrome", "review my tabs", "what's open on my phone". Can't read history, settings, or anything else.
---

# chrome-open-tabs

Lists open tabs by reading Chromium browsers' on-disk stores.
`npx @mindsocket/chrome-open-tabs …`, or `npm install -g @mindsocket/chrome-open-tabs`.

## Answering

Answer the question at the length it deserves. The tool prints far more than any
one question needs — profile names, account emails, modes, per-device counts,
ages — and repeating it back is cognitive load, not thoroughness. A tab count is
an answer in one line. Quote a detail only where it changes the answer or the
user's next move.

Freshness is the main case. Fresh data needs no remark; say how old a reading is
when its age undermines what you'd otherwise be claiming.

Don't explain a failure you can't see the cause of. Report what the error says
and leave it there.

## Snapshots, not live tabs

Every reading is a snapshot with an age, not the live browser. Absence is the
weaker evidence: a tab in a 14-hour-old snapshot really was open then, but one
missing from it may have been opened and closed between syncs.

- **Stale** — that browser hasn't run since it last synced.
- **Missing device** — same cause, reads as "no tabs" rather than an error.
- **Locked** — a running browser holds its sync DB open, so the read falls back
  to local tabs and synced devices vanish (`locked` in JSON).

The fix is in the browser, not the tool: opening the browser that owns the
missing tabs, or closing the one holding the lock, makes it sync. Tell the user
that — not to re-run a command.

## Commands

- `discover` — browsers, profiles, devices. `--counts` adds tab counts by opening
  every store (slow).
- `tabs` (default) — the list.

Both take `-b/--browser` (name or User Data path), `-p/--profile` (folder, display
name, account email, or path), `--json`. `tabs` adds `-d/--device`, `--pinned`.

Omitting a level targets everything at it. Target as narrowly as the question
allows. Tip: Use `discover` to work out targeted `--browser`/`--profile`/`--device` params for calling `tabs`.

## Output

All on stdout, provenance above the tabs:

```
[chrome/Default] sync-data — sync database (6 unique tabs, updated 12m ago)
    Pixel-Test: 3 tabs (synced 14h ago)
    Workshop-Laptop: 4 tabs (synced 12m ago)
```

`--json` gives `{ sources, tabs }`; `sources[]` carries `mode`, `note`, `locked`,
`error`, `devices[].lastSynced` (UTC ISO — convert before quoting a local time).
Read `sources` too: empty `tabs` beside a `sources` error is a failed read, not an
empty browser.

## Modes

- `sync-data` — sync database; the only mode that sees other devices, so `-d`
  needs it.
- `session-files` — local only, no device info. Used when there's no sync DB, or
  it's locked.
- `arc-sidebar` — Arc only; spaces appear as profiles, pinned excluded unless
  `--pinned`.
