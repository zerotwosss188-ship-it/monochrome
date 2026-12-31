'use strict';

/* ============================================================================
   9. QUEUE & PLAYBACK
   ============================================================================ */
function getCurrentTrack() {
  if (state.queueIndex < 0 || state.queueIndex >= state.queue.length) return null;
  return state.tracks.get(state.queue[state.queueIndex]) || null;
}

function getVisibleContextTracks() {
  if (state.view === 'library') {
    let all = getLibraryTracks();
    if (state.libraryFilter === 'local') all = all.filter((t) => t.type === 'local');
    else if (state.libraryFilter === 'youtube') all = all.filter((t) => t.type === 'youtube');
    return filterTracks(all);
  }
  if (state.view === 'youtube') {
    return filterTracks(getYouTubeTracks());
  }
  if (state.view === 'playlists' && state.currentPlaylistId) {
    const pl = state.playlists.get(state.currentPlaylistId);
    if (pl) {
      return filterTracks(
        pl.trackIds.map((id) => state.tracks.get(id)).filter(Boolean)
      );
    }
  }
  return [];
}

function getNextIndex() {
  if (state.queue.length === 0) return null;
  if (state.shuffle) {
    if (state.queue.length === 1) return state.repeat === 'all' ? 0 : null;
    let idx, guard = 0;
    do {
      idx = Math.floor(Math.random() * state.queue.length);
      guard++;
    } while (idx === state.queueIndex && guard < 20);
    return idx;
  }
  const next = state.queueIndex + 1;
  if (next >= state.queue.length) {
    return state.repeat === 'all' ? 0 : null;
  }
  return next;
}

function getPrevIndex() {
  if (state.queue.length === 0) return null;
  if (state.shuffle) return getNextIndex();
  const prev = state.queueIndex - 1;
  if (prev < 0) {
    return state.repeat === 'all' ? state.queue.length - 1 : null;
  }
  return prev;
}

/* ---- Queue management (pure array/index edits; playback untouched) ---- */
function pruneQueueForRemovedTracks(idSet, wasCurrent) {
  const currentId = wasCurrent ? null : state.currentTrackId;
  const newQueue = [];
  let newIndex = -1;
  for (const id of state.queue) {
    if (idSet.has(id)) continue;
    if (id === currentId) newIndex = newQueue.length;
    newQueue.push(id);
  }
  state.queue = newQueue;
  if (wasCurrent) {
    state.currentTrackId = null;
    state.queueIndex = -1;
  } else if (currentId) {
    state.queueIndex = newIndex;
  } else {
    state.queueIndex = -1;
  }
}

function playNextInQueue(trackId) {
  const t = state.tracks.get(trackId);
  if (!t) return;
  if (!state.currentTrackId || state.queueIndex < 0 || state.queueIndex >= state.queue.length) {
    // Nothing is playing yet: treat "Play next" as "start this track now".
    playFromContext(trackId, state.queue.length ? state.queue.slice() : [trackId]);
    return;
  }
  const currentId = state.queueIndex >= 0 ? state.queue[state.queueIndex] : null;
  if (trackId === currentId) {
    toast('This track is already playing');
    return;
  }
  const existing = state.queue.indexOf(trackId);
  if (existing >= 0) {
    state.queue.splice(existing, 1);
    if (existing < state.queueIndex) state.queueIndex--;
  }
  let insertAt = 0;
  if (currentId) {
    const ci = state.queue.indexOf(currentId);
    insertAt = ci >= 0 ? ci + 1 : 0;
  }
  state.queue.splice(insertAt, 0, trackId);
  if (state.queueIndex < -1) state.queueIndex = -1;
  if (state.currentTrackId && currentId) state.queueIndex = state.queue.indexOf(currentId);
  renderQueue();
  toast('Playing next: ' + (t.title || 'track'));
}

function addToQueue(trackId, opts) {
  opts = opts || {};
  const t = state.tracks.get(trackId);
  if (!t) return false;
  if (state.queue.includes(trackId)) {
    if (!opts.silent) toast('Already in the queue');
    return false;
  }
  state.queue.push(trackId);
  if (!opts.silent) {
    renderQueue();
    toast('Added to queue: ' + (t.title || 'track'));
  }
  return true;
}

function addTracksToQueue(trackIds) {
  let added = 0;
  for (const id of trackIds || []) {
    if (addToQueue(id, { silent: true })) added++;
  }
  if (added > 0) {
    renderQueue();
    toast('Added ' + added + ' track' + (added > 1 ? 's' : '') + ' to queue');
  } else {
    toast('Already in the queue');
  }
  return added;
}

function moveQueueItem(from, to) {
  if (from === to || from < 0 || to < 0 || from >= state.queue.length || to >= state.queue.length) return;
  const currentId = state.queueIndex >= 0 ? state.queue[state.queueIndex] : null;
  const [moved] = state.queue.splice(from, 1);
  state.queue.splice(to, 0, moved);
  if (currentId) state.queueIndex = state.queue.indexOf(currentId);
  renderQueue();
}

function removeQueueItem(idx) {
  if (idx < 0 || idx >= state.queue.length) return;
  const currentId = state.queueIndex >= 0 ? state.queue[state.queueIndex] : null;
  if (idx === state.queueIndex && state.queue[idx] === state.currentTrackId) {
    toast('The playing track stays in the queue — skip it or use Clear');
    return;
  }
  state.queue.splice(idx, 1);
  if (currentId) state.queueIndex = state.queue.indexOf(currentId);
  else state.queueIndex = -1;
  if (state.currentTrackId && state.queueIndex < 0 && state.queue.length > 0) {
    // Current track is still playing but no longer in the queue: re-anchor at the top.
    state.queue.unshift(currentId || state.currentTrackId);
    state.queueIndex = 0;
  }
  renderQueue();
}

function clearQueue() {
  if (state.queue.length === 0) return;
  const prevQueue = state.queue.slice();
  const prevIndex = state.queueIndex;
  const currentId = (prevIndex >= 0 && prevQueue[prevIndex]) ? prevQueue[prevIndex] : null;
  if (currentId) {
    if (prevQueue.length <= 1) {
      toast('Nothing else in the queue');
      return;
    }
    state.queue = [currentId];
    state.queueIndex = 0;
  } else {
    state.queue = [];
    state.queueIndex = -1;
  }
  renderQueue();
  toast(currentId ? 'Cleared upcoming tracks' : 'Queue cleared', undefined, {
    actionLabel: 'Undo',
    duration: 7000,
    onAction: () => {
      const playingId = state.currentTrackId;
      const restored = prevQueue.slice();
      let idx = prevIndex;
      if (playingId) {
        idx = restored.indexOf(playingId);
        if (idx < 0) { restored.unshift(playingId); idx = 0; }
      }
      state.queue = restored;
      state.queueIndex = idx;
      renderQueue();
    },
  });
}

let isAdvancing = false;

/* ---- Resume positions ("Continue Listening") ---- */
const RESUME_MIN_START = 5;           // shorter than this = not worth resuming
const RESUME_END_GUARD = 8;           // last seconds count as finished
const RESUME_SAVE_EVERY_MS = 4000;    // throttle IndexedDB writes
const RESUME_FRESH_MS = 1200;         // let engines finish seeking before sampling

function resumeEndGuard(dur) {
  // The last seconds of a track count as "finished"; shrink the guard for short tracks
  if (!(dur > 0)) return RESUME_END_GUARD;
  return Math.min(RESUME_END_GUARD, Math.max(2, dur * 0.15));
}

function getResumePosition(track) {
  if (!track) return 0;
  const pos = Number(track.resumeAt) || 0;
  const dur = Number(track.duration) || 0;
  if (pos < RESUME_MIN_START) return 0;
  if (dur > 0 && pos > dur - resumeEndGuard(dur)) return 0;
  return pos;
}

// Exact paused position for a released local engine. Unlike getResumePosition this
// keeps short pauses (under 5 s) exact while still restarting finished tracks.
function getPausedResumeStart(track) {
  if (!track) return 0;
  if (LocalEngine.currentTrackId !== track.id) return getResumePosition(track);
  const time = LocalEngine.getTime();
  const duration = LocalEngine.getDuration() || Number(track.duration) || 0;
  if (!isFinite(time) || time < 0.25) return 0;
  if (duration > 0 && time >= duration - resumeEndGuard(duration)) return 0;
  return time;
}

function getPlaybackPosition() {
  if (state.activeEngine === 'local') {
    return { time: LocalEngine.getTime(), dur: LocalEngine.getDuration() };
  }
  if (state.activeEngine === 'youtube') {
    return { time: YouTubeEngine.getTime(), dur: YouTubeEngine.getDuration() };
  }
  return { time: 0, dur: 0 };
}

function saveCurrentResumePosition(force) {
  const track = getCurrentTrack();
  if (!track || !state.activeEngine) return;
  const now = Date.now();
  if (!force && (!state.isPlaying || now - state.playStartedAt < RESUME_FRESH_MS)) return;
  const pos = getPlaybackPosition();
  if (!isFinite(pos.time) || pos.time <= 1) return;
  if (!force && now - state.lastResumeSaveAt < RESUME_SAVE_EVERY_MS) return;
  state.lastResumeSaveAt = now;
  let resume = pos.time;
  if (pos.dur > 0 && resume >= pos.dur - resumeEndGuard(pos.dur)) resume = 0;
  if (!force && Math.abs((track.resumeAt || 0) - resume) < 1) return;
  if ((track.resumeAt || 0) === resume) return;
  track.resumeAt = resume;
  saveTrack(track);
}

function onTrackEnded() {
  if (isAdvancing) return;
  isAdvancing = true;
  setTimeout(() => { isAdvancing = false; }, 350);

  // The finished track should not offer "resume" any more
  const endedTrack = getCurrentTrack();
  if (endedTrack && endedTrack.resumeAt) {
    endedTrack.resumeAt = 0;
    saveTrack(endedTrack);
  }
  state.lastResumeSaveAt = 0;
  refreshContinueStrip();

  if (state.sleepTimer && state.sleepTimer.mode === 'end') {
    completeSleepTimer('end');
    return;
  }

  if (state.repeat === 'one') {
    const track = getCurrentTrack();
    if (!track) return;
    if (track.type === 'local' && LocalEngine.audio) {
      LocalEngine.audio.currentTime = 0;
      LocalEngine.audio.play().catch(() => {});
    } else if (track.type === 'youtube') {
      if (YouTubeEngine.player && YouTubeEngine.ready) {
        try {
          YouTubeEngine.player.seekTo(0, true);
          YouTubeEngine.player.playVideo();
        } catch (e) {}
      } else {
        YouTubeEngine.play(track, 0);
      }
    }
    return;
  }

  const nextIdx = getNextIndex();
  if (nextIdx !== null) {
    state.queueIndex = nextIdx;
    const nextTrackId = state.queue[nextIdx];
    if (nextTrackId) playTrack(nextTrackId, { fromQueue: true });
  } else {
    state.isPlaying = false;
    if (state.activeEngine === 'local') LocalEngine.release();
    else if (state.activeEngine === 'youtube') YouTubeEngine.unload();
    updatePlayerUI();
  }
}

async function playTrack(trackId, opts) {
  opts = opts || {};
  const track = state.tracks.get(trackId);
  if (!track) return;

  // Remember where the outgoing track stopped before switching engines
  saveCurrentResumePosition(true);

  if (state.activeEngine === 'local') {
    LocalEngine.pause();
    stopVisualizer();
  } else if (state.activeEngine === 'youtube') {
    // Free the iframe player while a local file (or nothing) is playing.
    YouTubeEngine.unload();
  }

  state.currentTrackId = trackId;
  if (!opts.fromQueue) {
    const idx = state.queue.indexOf(trackId);
    if (idx >= 0) state.queueIndex = idx;
  }

  const resumeAt = opts.resume ? getResumePosition(track) : 0;
  state.playStartedAt = Date.now();
  state.lastResumeSaveAt = 0;
  track.resumeAt = resumeAt;
  track.lastPlayedAt = Date.now();
  track.playCount = (Number(track.playCount) || 0) + 1;
  saveTrack(track);
  tapTimes = [];

  if (track.type === 'local') {
    state.activeEngine = 'local';
    state.isPlaying = true;
    PulseEngine.resetHistory();
    await LocalEngine.play(track, resumeAt);
    if (state.currentTrackId === trackId && state.activeEngine === 'local') {
      startVisualizer();
    }
  } else {
    // Switching to YouTube frees the local audio pipeline until a local track plays again.
    LocalEngine.release();
    state.activeEngine = 'youtube';
    state.isPlaying = true;
    applyRememberedBpm(track);
    PulseEngine.resetHistory();
    stopVisualizer();
    clearVisualizerCanvas();
    await YouTubeEngine.play(track, resumeAt);
  }

  syncOutputVolume();
  updatePlayerUI();
  if (AppActivity.isForeground()) updateProgressUI();
  updateMediaSession(track);
  renderQueue();
  refreshContinueStrip();
}

function playFromContext(trackId, contextIds, opts) {
  state.queue = contextIds.slice();
  let idx = state.queue.indexOf(trackId);
  if (idx < 0) {
    state.queue.unshift(trackId);
    idx = 0;
  }
  state.queueIndex = idx;
  playTrack(trackId, Object.assign({ fromQueue: true }, opts || {}));
}

function pausePlayback() {
  saveCurrentResumePosition(true);
  if (state.activeEngine === 'local') {
    // Release the decoder, blob URL, and Web Audio graph while paused; the
    // saved position is restored by LocalEngine.play() on resume.
    LocalEngine.release();
    stopVisualizer();
  } else if (state.activeEngine === 'youtube') {
    // Pausing ends the iframe session; resuming recreates it at the saved position.
    YouTubeEngine.pause();
    YouTubeEngine.unload();
  }
  state.isPlaying = false;
  updatePlayerUI();
  refreshContinueStrip();
}

function resumePlayback() {
  const track = getCurrentTrack();
  if (!track) {
    const fallback = getVisibleContextTracks();
    if (fallback.length > 0) {
      playFromContext(fallback[0].id, fallback.map((t) => t.id));
    } else {
      toast('No tracks to play');
    }
    return;
  }

  if (state.activeEngine === 'local') {
    state.isPlaying = true;
    if (LocalEngine.isReleased()) {
      LocalEngine.play(track, getPausedResumeStart(track));
    } else {
      LocalEngine.ensureAudioContext();
      LocalEngine.audio.play().catch((e) => {
        toast('Playback failed: ' + (e.message || 'error'), 'error');
      });
    }
    startVisualizer();
  } else if (state.activeEngine === 'youtube') {
    state.isPlaying = true;
    if (YouTubeEngine.player && YouTubeEngine.ready) {
      try { YouTubeEngine.player.playVideo(); } catch (e) {}
    } else {
      // Player was unloaded on pause; rebuild it and continue from the saved spot.
      YouTubeEngine.play(track, getResumePosition(track));
    }
  } else {
    state.isPlaying = true;
  }

  updatePlayerUI();
}
