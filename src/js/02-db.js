'use strict';

/* ============================================================================
   3. INDEXEDDB HELPERS
   ============================================================================ */
function openDB() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error('IndexedDB is not supported'));
      return;
    }
    let req;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (e) {
      reject(e);
      return;
    }
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('tracks')) {
        db.createObjectStore('tracks', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('playlists')) {
        db.createObjectStore('playlists', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('youtubeSources')) {
        db.createObjectStore('youtubeSources', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error || new Error('Failed to open DB'));
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
}

function idbGetAll(db, store) {
  return new Promise((resolve, reject) => {
    if (!db) { resolve([]); return; }
    try {
      const tx = db.transaction(store, 'readonly');
      const req = tx.objectStore(store).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror   = () => reject(req.error);
    } catch (e) { reject(e); }
  });
}

function idbPut(db, store, value) {
  return new Promise((resolve, reject) => {
    if (!db) { resolve(); return; }
    try {
      const tx = db.transaction(store, 'readwrite');
      const req = tx.objectStore(store).put(value);
      req.onsuccess = () => resolve();
      req.onerror   = () => reject(req.error);
    } catch (e) { reject(e); }
  });
}

function idbDelete(db, store, key) {
  return new Promise((resolve, reject) => {
    if (!db) { resolve(); return; }
    try {
      const tx = db.transaction(store, 'readwrite');
      const req = tx.objectStore(store).delete(key);
      req.onsuccess = () => resolve();
      req.onerror   = () => reject(req.error);
    } catch (e) { reject(e); }
  });
}

function idbClear(db, store) {
  return new Promise((resolve, reject) => {
    if (!db) { resolve(); return; }
    try {
      const tx = db.transaction(store, 'readwrite');
      const req = tx.objectStore(store).clear();
      req.onsuccess = () => resolve();
      req.onerror   = () => reject(req.error);
    } catch (e) { reject(e); }
  });
}

async function saveTrack(track) {
  try {
    await idbPut(state.db, 'tracks', track);
  } catch (e) {
    console.error('saveTrack failed:', e);
    if (e && (e.name === 'QuotaExceededError' || e.code === 22)) {
      toast('Storage full — could not save track', 'error');
    }
  }
}
async function savePlaylist(pl) {
  try { await idbPut(state.db, 'playlists', pl); } catch (e) { console.error(e); }
}
async function saveYouTubeSource(src) {
  try { await idbPut(state.db, 'youtubeSources', src); } catch (e) { console.error(e); }
}
async function saveSetting(key, value) {
  try { await idbPut(state.db, 'settings', { key, value }); } catch (e) {}
}
