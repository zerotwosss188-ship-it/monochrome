'use strict';

/* ============================================================================
   17. INITIALIZATION
   ============================================================================ */
async function loadAllFromDB() {
  try {
    const tracks = await idbGetAll(state.db, 'tracks');
    tracks.forEach((t) => {
      if (t.type === 'youtube' && t.videoId && !t.thumbnail) {
        t.thumbnail = ytThumbUrl(t.videoId);
      }
      state.tracks.set(t.id, t);
    });

    const playlists = await idbGetAll(state.db, 'playlists');
    playlists.forEach((p) => state.playlists.set(p.id, p));

    const sources = await idbGetAll(state.db, 'youtubeSources');
    sources.forEach((s) => {
      if (!s.thumbnail && s.videoIds && s.videoIds[0]) {
        s.thumbnail = ytThumbUrl(s.videoIds[0]);
      }
      state.youtubeSources.set(s.id, s);
    });

    // Repair saved data: drop YouTube sources left empty by a failed/interrupted
    // import (they blocked re-adding with "already added"), detach tracks whose
    // source no longer exists, and remove legacy auto-created playlist mirrors now
    // that YouTube playlists live only in YouTube Streams.
    for (const [sid, src] of Array.from(state.youtubeSources.entries())) {
      const srcTracks = Array.from(state.tracks.values()).filter((t) => t.youtubeSourceId === sid);
      if (srcTracks.length === 0) {
        state.youtubeSources.delete(sid);
        try { await idbDelete(state.db, 'youtubeSources', sid); } catch (e) {}
      }
    }
    await detachOrphanedYouTubeTracks();
    await pruneLegacyLinkedPlaylists();

    const settings = await idbGetAll(state.db, 'settings');
    settings.forEach((s) => {
      if (s.key === 'volume' && typeof s.value === 'number') state.volume = s.value;
      else if (s.key === 'muted') state.muted = !!s.value;
      else if (s.key === 'shuffle') state.shuffle = !!s.value;
      else if (s.key === 'repeat' && ['off', 'all', 'one'].includes(s.value)) {
        state.repeat = s.value;
      } else if (s.key === 'pulseEnabled') {
        state.pulseEnabled = !!s.value;
      } else if (s.key === 'performanceMode') {
        state.performanceMode = !!s.value;
      } else if (s.key === 'closeToTray') {
        state.closeToTray = s.value !== false;
      } else if (s.key === 'pulseBpm' && typeof s.value === 'number') {
        state.pulseBpm = clampNum(Math.round(s.value), 60, 180);
        state.pulseDefaultBpm = state.pulseBpm;
      } else if (s.key === 'pulseIntensity' && PULSE_INTENSITY[s.value]) {
        state.pulseIntensity = s.value;
      } else if (s.key === 'librarySort' && ['added', 'title', 'artist', 'duration', 'played'].includes(s.value)) {
        state.librarySort = s.value;
      } else if (s.key === 'playbackRate' && PLAYBACK_RATES.includes(Number(s.value))) {
        state.playbackRate = Number(s.value);
      } else if (s.key === 'eqPreset' && EQ_PRESETS[s.value]) {
        state.eqPreset = s.value;
      } else if (s.key === 'eqBands' && Array.isArray(s.value) && s.value.length === EQ_FREQS.length) {
        const bands = s.value.map((v) => clampNum(Number(v) || 0, -12, 12));
        if (bands.every((v) => isFinite(v))) {
          state.eqBands = bands;
        }
      }
    });
    // The saved bands are the source of truth; derive the matching preset (or 'custom').
    state.eqPreset = getMatchingEqPreset();
  } catch (e) {
    console.error('DB load failed:', e);
    toast('Could not load saved library', 'error');
  }
}

function onAppActivityChange(active) {
  // Visual-only work pauses in the background; playback itself keeps running.
  LocalEngine.setAnalysisEnabled(active);
  if (state.activeEngine === 'local' && state.isPlaying) {
    if (active) startVisualizer();
    else pauseVisualizer();
  }
  PulseEngine.onActivityChange();
  syncTempoReadoutLoop();
  YouTubeEngine.onActivityChange();
  if (active) {
    if (state.activeEngine) updateProgressUI();
    syncSleepTimerSchedule();
  }
}

async function init() {
  AppActivity.init(onAppActivityChange);
  try {
    state.db = await openDB();
  } catch (e) {
    console.error('IndexedDB unavailable:', e);
    toast('IndexedDB unavailable — changes will not persist', 'error');
  }

  LocalEngine.init();
  await loadAllFromDB();
  await syncDesktopPreferences();

  LocalEngine.setPlaybackRate(state.playbackRate || 1);
  syncOutputVolume();

  bindEvents();
  setupDragAndDrop();

  renderSidebar();
  renderContent();
  applyPerformanceMode();
  updatePlayerUI();
  renderQueue();
  updateSleepTimerUI();
  refreshStorageInfo();

  console.log('[Monochrome] ready —', state.tracks.size, 'tracks loaded');
}

init();
