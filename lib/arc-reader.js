'use strict';

/**
 * Arc reader.
 *
 * Arc ignores the Chromium session/sync stores for open tabs and keeps its own
 * sidebar model in StorableSidebar.json:
 *
 *   sidebar.containers[] → { items: [...], spaces: [...] }
 *   spaces   — flat [id, space, id, space, ...]; each space has a title, the
 *              User Data profile it renders in, and containerIDs
 *              [ 'pinned', <id>, 'unpinned', <id> ]
 *   items    — flat [id, item, ...]; a tree linked by parentID/childrenIds.
 *              Leaves with data.tab.savedURL are tabs.
 *
 * Unpinned tabs are the open ones; pinned tabs behave like bookmarks and are
 * only included on request.
 */

const fs = require('fs');

function unflatten(list) {
  // Arc serialises dictionaries as [key, value, key, value, ...]
  const out = {};
  for (let i = 0; i < list.length - 1; i += 2) {
    if (typeof list[i] === 'string') out[list[i]] = list[i + 1];
  }
  return out;
}

function loadContainers(sidebarPath) {
  const data = JSON.parse(fs.readFileSync(sidebarPath, 'utf8'));
  const containers = (data.sidebar && data.sidebar.containers) || [];
  return containers.filter(c => c && Array.isArray(c.items) && Array.isArray(c.spaces));
}

function profileDirForSpace(space) {
  const profile = space.profile || {};
  if (profile.custom && profile.custom._0 && profile.custom._0.directoryBasename) {
    return profile.custom._0.directoryBasename;
  }
  return 'Default';
}

/** All spaces across containers: { id, title, profileDir, containers: {pinned, unpinned} }. */
function listSpaces(sidebarPath) {
  const spaces = [];
  for (const container of loadContainers(sidebarPath)) {
    for (const space of container.spaces) {
      if (!space || typeof space !== 'object' || !space.id) continue;
      spaces.push({
        id: space.id,
        title: space.title || null,
        profileDir: profileDirForSpace(space),
        containers: unflatten(space.containerIDs || []),
      });
    }
  }
  return spaces;
}

function indexItems(container) {
  const byId = new Map();
  const byParent = new Map();
  for (const item of container.items) {
    if (!item || typeof item !== 'object' || !item.id) continue;
    byId.set(item.id, item);
    const parent = item.parentID;
    if (!byParent.has(parent)) byParent.set(parent, []);
    byParent.get(parent).push(item);
  }
  return { byId, byParent };
}

function collectTabs(byParent, rootId, out) {
  for (const item of byParent.get(rootId) || []) {
    const tab = item.data && item.data.tab;
    if (tab && tab.savedURL) {
      out.push({ url: tab.savedURL, title: tab.savedTitle || '', lastActive: tab.timeLastActiveAt || 0 });
    }
    collectTabs(byParent, item.id, out);
  }
}

/**
 * Open tabs for one Arc space (or every space when spaceId is null).
 * Returns the same shape as the Chromium readers.
 */
function readFromArc(sidebarPath, { spaceId = null, includePinned = false } = {}) {
  const allTabs = new Map();

  for (const container of loadContainers(sidebarPath)) {
    const { byParent } = indexItems(container);

    for (const space of container.spaces) {
      if (!space || typeof space !== 'object' || !space.id) continue;
      if (spaceId && space.id !== spaceId) continue;

      const roots = unflatten(space.containerIDs || []);
      const tabs = [];
      if (roots.unpinned) collectTabs(byParent, roots.unpinned, tabs);
      if (includePinned && roots.pinned) collectTabs(byParent, roots.pinned, tabs);

      for (const { url, title } of tabs) {
        if (!url || url.startsWith('chrome://') || url.startsWith('about:')) continue;
        if (!allTabs.has(url)) allTabs.set(url, { title: title || '', devices: new Set(['this device']) });
        const entry = allTabs.get(url);
        if (!entry.title && title) entry.title = title;
      }
    }
  }

  // Arc has no sync metadata, so the sidebar store's mtime is the freshness signal.
  const syncTimes = new Map([['this device', fs.statSync(sidebarPath).mtimeMs]]);

  return { allTabs, knownDevices: new Set(['this device']), syncTimes };
}

module.exports = { readFromArc, listSpaces };
