'use strict';

/* ---- Backup, export & reset ---- */
function sanitizeTrackForBackup(t) {
  const copy = {};
  for (const [k, v] of Object.entries(t)) {
    if (k === 'blob') continue;
    if (typeof Blob !== 'undefined' && v instanceof Blob) continue;
    copy[k] = v;
  }
  return copy;
}

function safeFilename(name) {
  return String(name || 'file').replace(/[\\/:*?"<>|]+/g, '_').trim().slice(0, 120) || 'file';
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    try { URL.revokeObjectURL(url); } catch (e) {}
    a.remove();
  }, 1500);
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : '');
    };
    reader.onerror = () => reject(reader.error || new Error('Could not read audio file'));
    reader.readAsDataURL(blob);
  });
}

async function exportLibraryBackup() {
  const payload = {
    app: 'monochrome',
    version: 1,
    exportedAt: new Date().toISOString(),
    tracks: getAllTracks().map(sanitizeTrackForBackup),
    playlists: Array.from(state.playlists.values()).map((p) => {
      const entry = {
        id: p.id,
        name: p.name,
        trackIds: p.trackIds.slice(),
        createdAt: p.createdAt || 0,
      };
      if (p.youtubeSourceId) entry.youtubeSourceId = p.youtubeSourceId;
      return entry;
    }),
    youtubeSources: Array.from(state.youtubeSources.values()).map((s) => Object.assign({}, s, {
      videoIds: Array.isArray(s.videoIds) ? s.videoIds.slice() : [],
    })),
    settings: {
      volume: state.volume,
      muted: state.muted,
      shuffle: state.shuffle,
      repeat: state.repeat,
      pulseEnabled: state.pulseEnabled,
      performanceMode: state.performanceMode,
      pulseBpm: state.pulseDefaultBpm,
      pulseIntensity: state.pulseIntensity,
      librarySort: state.librarySort,
      playbackRate: state.playbackRate,
      eqPreset: state.eqPreset,
      eqBands: state.eqBands.slice(),
    },
  };
  const text = JSON.stringify(payload, null, 2);
  const date = new Date().toISOString().slice(0, 10);
  const filename = 'monochrome-backup-' + date + '.json';
  const summary = countLabel(payload.tracks.length, 'track') + ' · ' + countLabel(payload.playlists.length, 'playlist');

  if (MonochromeNative.isDesktop()) {
    try {
      const savedPath = await MonochromeNative.saveTextFile(filename, text);
      if (!savedPath) return;
      toast('Backup exported · ' + summary);
    } catch (e) {
      toast('Backup export failed: ' + (e && e.message ? e.message : e), 'error');
    }
    return;
  }

  const blob = new Blob([text], { type: 'application/json' });
  downloadBlob(blob, filename);
  toast('Backup exported · ' + summary);
}

async function exportLocalAudioFiles() {
  const locals = getLocalTracks().filter((t) => t.blob);
  if (locals.length === 0) {
    toast('No local audio files to export', 'error');
    return;
  }

  if (MonochromeNative.isDesktop()) {
    try {
      const files = [];
      for (const t of locals) {
        const name = t.filename || ((t.title || 'track') + '.mp3');
        files.push({ name: safeFilename(name), dataBase64: await blobToBase64(t.blob) });
      }
      const count = await MonochromeNative.exportAudioFiles(files);
      if (count == null) return;
      toast('Exported ' + count + ' local file' + (count === 1 ? '' : 's'));
    } catch (e) {
      toast('Audio export failed: ' + (e && e.message ? e.message : e), 'error');
    }
    return;
  }

  toast('Exporting ' + locals.length + ' file' + (locals.length === 1 ? '' : 's') + ' — allow multiple downloads if prompted', undefined, { duration: 5000 });
  for (const t of locals) {
    try {
      const name = t.filename || ((t.title || 'track') + '.mp3');
      downloadBlob(t.blob, safeFilename(name));
    } catch (e) {}
    // Small gap so browsers don't collapse the downloads into one prompt.
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
}

async function restoreFromBackupFile(file) {
  if (!file) return;
  if (file.size > 20 * 1024 * 1024) {
    toast('Backup file is too large (limit 20 MB)', 'error');
    return;
  }
  let payload;
  try {
    payload = JSON.parse(await file.text());
  } catch (e) {
    toast('That file isn\'t valid JSON', 'error');
    return;
  }
  if (!payload || payload.app !== 'monochrome' || !Array.isArray(payload.tracks) || !Array.isArray(payload.playlists)) {
    toast('Not a Monochrome backup file', 'error');
    return;
  }
  const ytCount = payload.tracks.filter((t) => t && t.type === 'youtube').length;
  const localCount = payload.tracks.filter((t) => t && t.type === 'local').length;
  let dateLabel = 'unknown date';
  if (payload.exportedAt) {
    const d = new Date(payload.exportedAt);
    if (!isNaN(d.getTime())) dateLabel = d.toLocaleString();
  }
  showConfirmModal({
    title: 'Restore backup?',
    message: 'Backup from ' + dateLabel + ' — ' + countLabel(ytCount, 'YouTube track') + ', ' + countLabel(localCount, 'local track entry', 'local track entries') + ', ' + countLabel(payload.playlists.length, 'playlist') + '.',
    detail: 'New items are added and existing tracks and playlists are merged without deleting anything. Local audio files can\'t be restored from JSON unless they are already in this browser. Saved preferences in the backup will be applied.',
    confirmLabel: 'Restore',
    onConfirm: () => { applyBackup(payload); },
  });
}

async function applyBackup(payload) {
  let newTracks = 0;
  let updatedTracks = 0;
  let newPlaylists = 0;
  let newSources = 0;
  let missingLocal = 0;

  // YouTube sources first so restored tracks can reference them.
  for (const raw of Array.isArray(payload.youtubeSources) ? payload.youtubeSources : []) {
    if (!raw || typeof raw.id !== 'string') continue;
    const videoIds = Array.isArray(raw.videoIds) ? raw.videoIds.filter((v) => isSafeYouTubeId(v)) : [];
    const src = {
      id: raw.id,
      playlistId: isSafeYouTubeId(raw.playlistId) ? raw.playlistId : '',
      title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.slice(0, 200) : 'YouTube Playlist',
      videoIds,
      thumbnail: safeArtUrl(raw.thumbnail, videoIds[0] ? ytThumbUrl(videoIds[0]) : ''),
    };
    if (typeof raw.pulseBpm === 'number' && raw.pulseBpm > 0) src.pulseBpm = clampNum(Math.round(raw.pulseBpm), 60, 180);
    const existed = state.youtubeSources.has(src.id);
    state.youtubeSources.set(src.id, src);
    await saveYouTubeSource(src);
    if (!existed) newSources++;
  }

  // Tracks: YouTube entries are recreated from metadata; local entries only merge into
  // existing local tracks (their audio blobs live in IndexedDB and aren't in the backup).
  const rawTracks = payload.tracks.slice().sort((a, b) => (Number(a && a.addedAt) || 0) - (Number(b && b.addedAt) || 0));
  for (const raw of rawTracks) {
    if (!raw || typeof raw.id !== 'string') continue;
    if (raw.type === 'youtube') {
      if (!isSafeYouTubeId(raw.videoId)) continue;
      const rawTitle = typeof raw.title === 'string' ? raw.title.slice(0, 500) : '';
      const rawArtist = typeof raw.artist === 'string' ? raw.artist.slice(0, 300) : '';
      const rawThumb = safeArtUrl(raw.thumbnail, '');
      const rawDuration = isFinite(Number(raw.duration)) && Number(raw.duration) > 0 ? Number(raw.duration) : 0;
      const existing = state.tracks.get(raw.id);
      if (existing) {
        let changed = false;
        if ((!existing.title || existing.title === 'YouTube Video') && rawTitle) { existing.title = rawTitle; changed = true; }
        if ((!existing.artist || existing.artist === 'YouTube') && rawArtist) { existing.artist = rawArtist; changed = true; }
        if (!existing.duration && rawDuration) { existing.duration = rawDuration; changed = true; }
        if (!existing.thumbnail && rawThumb) { existing.thumbnail = rawThumb; changed = true; }
        if (changed) { await saveTrack(existing); updatedTracks++; }
        continue;
      }
      const hasSource = typeof raw.youtubeSourceId === 'string' && state.youtubeSources.has(raw.youtubeSourceId);
      const t = {
        id: raw.id,
        type: 'youtube',
        videoId: raw.videoId,
        youtubePlaylistId: hasSource && isSafeYouTubeId(raw.youtubePlaylistId) ? raw.youtubePlaylistId : null,
        youtubePlaylistIndex: hasSource && Number.isFinite(Number(raw.youtubePlaylistIndex)) ? Number(raw.youtubePlaylistIndex) : null,
        youtubeSourceId: hasSource ? raw.youtubeSourceId : null,
        title: rawTitle.trim() ? rawTitle : 'YouTube Video',
        artist: rawArtist.trim() ? rawArtist : 'YouTube',
        thumbnail: rawThumb || ytThumbUrl(raw.videoId),
        duration: rawDuration,
        addedAt: Number(raw.addedAt) || Date.now(),
        playCount: Math.max(0, Number(raw.playCount) || 0),
        lastPlayedAt: Math.max(0, Number(raw.lastPlayedAt) || 0),
        resumeAt: Math.max(0, Number(raw.resumeAt) || 0),
      };
      if (typeof raw.pulseBpm === 'number' && isFinite(raw.pulseBpm)) {
        t.pulseBpm = clampNum(Math.round(raw.pulseBpm), 60, 180);
      }
      state.tracks.set(t.id, t);
      await saveTrack(t);
      newTracks++;
    } else if (raw.type === 'local') {
      let match = state.tracks.get(raw.id);
      if (!match && typeof raw.filename === 'string' && raw.filename) {
        const sig = getLocalTrackSignature(raw.filename, raw.size);
        for (const t of state.tracks.values()) {
          if (t.type === 'local' && getLocalTrackSignature(t.filename || t.title, t.size) === sig) { match = t; break; }
        }
      }
      if (match) {
        let changed = false;
        if (typeof raw.title === 'string' && raw.title.trim() && match.title !== raw.title) { match.title = raw.title.slice(0, 500); changed = true; }
        if (typeof raw.artist === 'string' && raw.artist.trim() && match.artist !== raw.artist) { match.artist = raw.artist.slice(0, 300); changed = true; }
        if (typeof raw.duration === 'number' && isFinite(raw.duration) && raw.duration > 0 && !match.duration) { match.duration = raw.duration; changed = true; }
        if (Number(raw.playCount) > Number(match.playCount || 0)) { match.playCount = Number(raw.playCount); changed = true; }
        if (typeof raw.pulseBpm === 'number' && isFinite(raw.pulseBpm)) { match.pulseBpm = clampNum(Math.round(raw.pulseBpm), 60, 180); changed = true; }
        if (changed) { await saveTrack(match); updatedTracks++; }
      } else {
        missingLocal++;
      }
    }
  }

  // Playlists: merge IDs that point at tracks we actually have.
  for (const raw of payload.playlists) {
    if (!raw || typeof raw.id !== 'string' || typeof raw.name !== 'string') continue;
    let validIds = Array.isArray(raw.trackIds)
      ? raw.trackIds.filter((id) => typeof id === 'string' && state.tracks.has(id))
      : [];
    if (typeof raw.youtubeSourceId === 'string' && state.youtubeSources.has(raw.youtubeSourceId)) {
      // Older backups contain auto-created mirror playlists for YouTube playlists.
      // Those playlists live only in YouTube Streams now, so keep only user-added
      // tracks outside the source as a normal playlist.
      const sourceId = raw.youtubeSourceId;
      const sourceTrackIds = new Set();
      for (const t of state.tracks.values()) {
        if (t.youtubeSourceId === sourceId) sourceTrackIds.add(t.id);
      }
      validIds = validIds.filter((id) => !sourceTrackIds.has(id));
      if (validIds.length === 0) continue;
    }
    const existing = state.playlists.get(raw.id);
    if (existing) {
      const before = existing.trackIds.length;
      for (const id of validIds) {
        if (!existing.trackIds.includes(id)) existing.trackIds.push(id);
      }
      if (existing.trackIds.length !== before) await savePlaylist(existing);
    } else {
      const pl = {
        id: raw.id,
        name: raw.name.slice(0, 80) || 'Playlist',
        trackIds: Array.from(new Set(validIds)),
        createdAt: Number(raw.createdAt) || Date.now(),
      };
      state.playlists.set(pl.id, pl);
      await savePlaylist(pl);
      newPlaylists++;
    }
  }

  // Preferences.
  const s = payload.settings && typeof payload.settings === 'object' ? payload.settings : null;
  if (s) {
    if (typeof s.volume === 'number') {
      state.volume = clampNum(s.volume, 0, 1);
      await saveSetting('volume', state.volume);
    }
    if (typeof s.muted === 'boolean') {
      state.muted = s.muted;
      await saveSetting('muted', state.muted);
    }
    if (typeof s.shuffle === 'boolean') {
      state.shuffle = s.shuffle;
      await saveSetting('shuffle', state.shuffle);
    }
    if (['off', 'all', 'one'].includes(s.repeat)) {
      state.repeat = s.repeat;
      await saveSetting('repeat', state.repeat);
    }
    if (typeof s.pulseEnabled === 'boolean') {
      state.pulseEnabled = s.pulseEnabled;
      await saveSetting('pulseEnabled', state.pulseEnabled);
      document.documentElement.classList.toggle('pulse-on', state.pulseEnabled && !state.performanceMode);
      PulseEngine.onPlaybackChange();
    }
    if (typeof s.performanceMode === 'boolean') {
      state.performanceMode = s.performanceMode;
      await saveSetting('performanceMode', state.performanceMode);
    }
    if (typeof s.pulseBpm === 'number') {
      state.pulseDefaultBpm = clampNum(Math.round(s.pulseBpm), 60, 180);
      await saveSetting('pulseBpm', state.pulseDefaultBpm);
      const ct = getCurrentTrack();
      if (!ct || ct.type !== 'youtube' || !hasRememberedBpm(ct)) {
        PulseEngine.setBpm(state.pulseDefaultBpm, { persistDefault: false });
      }
    }
    if (PULSE_INTENSITY[s.pulseIntensity]) {
      state.pulseIntensity = s.pulseIntensity;
      await saveSetting('pulseIntensity', state.pulseIntensity);
    }
    if (['added', 'title', 'artist', 'duration', 'played'].includes(s.librarySort)) {
      state.librarySort = s.librarySort;
      await saveSetting('librarySort', state.librarySort);
    }
    if (PLAYBACK_RATES.includes(Number(s.playbackRate))) {
      state.playbackRate = Number(s.playbackRate);
      await saveSetting('playbackRate', state.playbackRate);
      LocalEngine.setPlaybackRate(state.playbackRate);
    }
    if (Array.isArray(s.eqBands) && s.eqBands.length === EQ_FREQS.length) {
      state.eqBands = s.eqBands.map((v) => clampNum(Number(v) || 0, -12, 12));
      state.eqPreset = getMatchingEqPreset();
      await saveSetting('eqBands', state.eqBands);
      await saveSetting('eqPreset', state.eqPreset);
      LocalEngine.applyEq();
    }
    if (typeof applyPerformanceMode === 'function') applyPerformanceMode();
  }

  syncOutputVolume();
  renderSidebar();
  renderContent();
  renderQueue();
  updatePlayerUI();
  refreshStorageInfo();

  const parts = [];
  parts.push('Added ' + newTracks + ' track' + (newTracks === 1 ? '' : 's'));
  if (updatedTracks > 0) parts.push('updated ' + updatedTracks);
  if (newPlaylists > 0) parts.push(newPlaylists + ' new playlist' + (newPlaylists === 1 ? '' : 's'));
  if (newSources > 0) parts.push(newSources + ' YouTube playlist' + (newSources === 1 ? '' : 's'));
  if (missingLocal > 0) parts.push(missingLocal + ' local track' + (missingLocal === 1 ? '' : 's') + ' without audio skipped');
  toast('Backup restored · ' + parts.join(' · '), undefined, { duration: 6000 });
}

async function resetAllData() {
  stopSleepTimerInterval();
  state.sleepTimer = null;
  try { if (state.isPlaying) pausePlayback(); } catch (e) {}
  try {
    if (typeof MonochromeNative !== 'undefined' && MonochromeNative.isDesktop()) {
      await MonochromeNative.setAutostartEnabled(false);
    }
  } catch (e) {}
  state.tracks.clear();
  state.playlists.clear();
  state.youtubeSources.clear();
  state.queue = [];
  state.queueIndex = -1;
  state.currentTrackId = null;
  state.selectedTrackIds.clear();
  state.selectionMode = false;
  if (state.db) {
    for (const store of ['tracks', 'playlists', 'youtubeSources', 'settings']) {
      try { await idbClear(state.db, store); } catch (e) {}
    }
  }
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.toLowerCase().startsWith('mono')) localStorage.removeItem(k);
    }
  } catch (e) {}
  // Reload so every in-memory preference returns to its default.
  setTimeout(() => { try { location.reload(); } catch (e) {} }, 150);
}
