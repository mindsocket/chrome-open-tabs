# Storage formats

Reference for the three stores the readers parse. All layouts confirmed against
real data, not documentation — treat them as observed rather than guaranteed.

## Sync data (LevelDB + protobuf)

`<profile>/Sync Data/LevelDB`, keys namespaced by datatype (`sessions-`,
`device_info-`, …) with `-dt-` for data and `-md-` for entity metadata.

```
DeviceInfoSpecifics → 1: cache_guid, 2: client_name, 8: last_updated_timestamp (ms)

SessionSpecifics    → 1: session_tag, 2: SessionHeader, 3: SessionTab
SessionHeader       → 2: SessionWindow[], 3: device_name
SessionWindow       → 4: open_tab_ids[]
SessionTab          → 1: tab_id, 4: nav_index, 7: TabNavigation[]
TabNavigation       → 2: virtual_url, 4: title
```

Session tags *are* device cache guids — that's the join between `sessions-` and
`device_info-`, and how sync times get attached to devices.

Varints must be parsed with multiplication, not `<<`: JavaScript evaluates
shifts at 32 bits, which silently corrupts millisecond timestamps.

Entity metadata (`sessions-md-*`) also carries per-entity modification times in
fields 6/8, if a finer-grained freshness signal is ever wanted than the
per-device `last_updated_timestamp`.

Brave uses this format unchanged, including for mobile devices.

## Session files (SNSS + Chrome Pickle)

`<profile>/Sessions/Session_*`, most recent file wins. Records are
length-prefixed commands:

- **Command 0, SetTabWindow** — byte offset 5 is `tab_id` (uint32); presence
  marks the tab as open in a window
- **Command 6, UpdateTabNavigation** — Chrome Pickle payload: `tab_id` (int32),
  `nav_index` (int32), `url` (UTF-8 length-prefixed), `title` (UTF-16-LE, char
  count prefix). Pickle strings are padded to 4-byte alignment

Tabs are filtered to those assigned to a window, and the highest `nav_index`
per tab is the current page.

## Arc sidebar (`~/Library/Application Support/Arc/StorableSidebar.json`)

Arc uses neither sync nor SNSS for open tabs.

`sidebar.containers[]` entries carrying both `items` and `spaces` hold the
model. Both arrays are flat `[key, value, key, value, …]` dictionaries.

A **space** has `title`, a `profile` (`{default: true}`, or
`{custom: {_0: {directoryBasename}}}` naming the User Data profile dir it
renders in), and `containerIDs` → `{pinned, unpinned}` root item ids.

**Items** form a tree via `parentID`; leaves with `data.tab.savedURL` are tabs.
Unpinned tabs are the open ones; pinned behaves like bookmarks, so they're
excluded unless asked for.
