'use strict';

/**
 * Chrome Sync Data reader
 */

const levelup = require('levelup');
const leveldown = require('leveldown');

function parseProto(buf, start, end) {
  if (start === undefined) start = 0;
  if (end === undefined) end = buf.length;
  const fields = {};
  let pos = start;
  while (pos < end) {
    let tag = 0, shift = 0;
    while (pos < end) {
      const b = buf[pos++];
      tag |= (b & 0x7f) << shift;
      shift += 7;
      if (!(b & 0x80)) break;
    }
    if (tag === 0) break;
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x7;
    if (!fields[fieldNum]) fields[fieldNum] = [];
    if (wireType === 0) {
      let val = 0; shift = 0;
      while (pos < end) {
        const b = buf[pos++];
        val |= (b & 0x7f) << shift;
        shift += 7;
        if (!(b & 0x80)) break;
      }
      fields[fieldNum].push(val);
    } else if (wireType === 2) {
      let len = 0; shift = 0;
      while (pos < end) {
        const b = buf[pos++];
        len |= (b & 0x7f) << shift;
        shift += 7;
        if (!(b & 0x80)) break;
      }
      fields[fieldNum].push(buf.slice(pos, pos + len));
      pos += len;
    } else if (wireType === 1) { pos += 8; }
    else if (wireType === 5) { pos += 4; }
    else break;
  }
  return fields;
}

function extractSessionData(syncDbPath) {
  return new Promise((resolve, reject) => {
    const db = levelup(leveldown(syncDbPath));
    let done = false;
    const fail = (err) => {
      if (done) return;
      done = true;
      if ((err.message || '').toLowerCase().includes('temporarily unavailable')) {
        err.locked = true;
      }
      reject(err);
      db.close(() => {});
    };
    db.on('error', fail);

    const headers = {};
    const tabsBySession = {};

    db.createReadStream()
      .on('data', ({ key, value }) => {
        const keyStr = key.toString();
        if (!keyStr.startsWith('sessions-') || keyStr.endsWith('GlobalMetadata')) return;

        const buf = Buffer.isBuffer(value) ? value : Buffer.from(value);
        try {
          const specifics = parseProto(buf);
          const sessionTag = specifics[1] ? specifics[1][0].toString('utf8') : null;
          if (!sessionTag) return;

          if (specifics[2] && specifics[2][0]) {
            if (!headers[sessionTag]) headers[sessionTag] = { deviceName: '', openTabIds: new Set() };
            const header = parseProto(specifics[2][0]);
            if (header[3] && header[3][0] && Buffer.isBuffer(header[3][0])) {
              headers[sessionTag].deviceName = header[3][0].toString('utf8');
            }
            if (header[2]) {
              header[2].forEach(winBuf => {
                const win = parseProto(winBuf);
                if (win[4]) win[4].forEach(id => headers[sessionTag].openTabIds.add(id));
              });
            }
          } else if (specifics[3] && specifics[3][0]) {
            if (!tabsBySession[sessionTag]) tabsBySession[sessionTag] = [];
            const tab = parseProto(specifics[3][0]);
            const tabId = tab[1] ? tab[1][0] : null;
            if (tabId === null || !tab[7] || tab[7].length === 0) return;

            const navIndex = (tab[4] && tab[4][0] !== undefined) ? tab[4][0] : tab[7].length - 1;
            const navBuf = tab[7][Math.min(navIndex, tab[7].length - 1)];
            const nav = parseProto(navBuf);
            const url = nav[2] ? nav[2][0].toString('utf8') : '';
            const title = nav[4] ? nav[4][0].toString('utf8') : '';

            if (!url || url.startsWith('chrome-')) return;
            tabsBySession[sessionTag].push({ tabId, url, title });
          }
        } catch (e) {
          process.stderr.write(`[warn] malformed entry ${keyStr.slice(0, 60)}: ${e.message}\n`);
        }
      })
      .on('error', fail)
      .on('end', () => {
        if (done) return;
        done = true;
        db.close((err) => {
          if (err) return reject(err);
          resolve({ headers, tabsBySession });
        });
      });
  });
}

async function readFromSyncData(profilePath, deviceFilter = null) {
  const syncDbPath = `${profilePath}/Sync Data/LevelDB`;
  const { headers, tabsBySession } = await extractSessionData(syncDbPath);

  const allTabs = new Map();
  const knownDevices = new Set();

  for (const [sessionTag, sessionTabs] of Object.entries(tabsBySession)) {
    const header = headers[sessionTag];
    if (!header || header.openTabIds.size === 0) continue;

    const deviceLabel = header.deviceName || sessionTag.slice(0, 12);
    knownDevices.add(deviceLabel);

    if (deviceFilter && deviceLabel !== deviceFilter) continue;

    const openTabs = sessionTabs.filter(t => header.openTabIds.has(t.tabId));
    for (const { url, title } of openTabs) {
      if (!allTabs.has(url)) {
        allTabs.set(url, { title: title || '', devices: new Set() });
      }
      const entry = allTabs.get(url);
      entry.devices.add(deviceLabel);
      if (!entry.title && title) entry.title = title;
    }
  }

  return { allTabs, knownDevices };
}

module.exports = { readFromSyncData };
