'use strict';

/* ============================================================================
   10. PROGRESS & MEDIA SESSION
   ============================================================================ */
let isSeeking = false;
const SLEEP_FADE_MS = 10000;

/* ---- Volume / fade helpers ---- */
function getSleepFadeScale() {
  const st = state.sleepTimer;
  if (!st || st.mode !== 'minutes') return 1;
  const remaining = st.endsAt - Date.now();
  if (remaining <= 0) return 0;
  if (remaining >= st.fadeMs) return 1;
  return clampNum(remaining / st.fadeMs, 0, 1);
}

function syncOutputVolume() {
  const v = clampNum(state.volume * getSleepFadeScale(), 0, 1);
  LocalEngine.setVolume(v);
  LocalEngine.setMuted(state.muted);
  YouTubeEngine.setVolume(v);
  YouTubeEngine.setMuted(state.muted);
}

function setMasterVolume(v, opts) {
  opts = opts || {};
  state.volume = clampNum(Number(v) || 0, 0, 1);
  state.muted = false;
  if (opts.persist !== false) {
    saveSetting('volume', state.volume);
    saveSetting('muted', false);
  }
  syncOutputVolume();
  updatePlayerUI();
}

function setMasterMuted(m, opts) {
  opts = opts || {};
  state.muted = !!m;
  if (opts.persist !== false) saveSetting('muted', state.muted);
  syncOutputVolume();
  updatePlayerUI();
}

function adjustVolumeBy(delta) {
  const next = Math.round(clampNum(state.volume + delta, 0, 1) * 100) / 100;
  setMasterVolume(next);
  toast('Volume ' + Math.round(next * 100) + '%');
}

/* ---- Seeking ---- */
function seekToTime(seconds) {
  const engine = state.activeEngine;
  if (!engine) return;
  const dur = engine === 'local' ? LocalEngine.getDuration() : YouTubeEngine.getDuration();
  if (!(dur > 0) || !isFinite(seconds)) return;
  const target = clampNum(seconds, 0, Math.max(0, dur - 0.05));
  if (engine === 'local') LocalEngine.seek(target);
  else if (engine === 'youtube') YouTubeEngine.seek(target);
  isSeeking = false;
  updateProgressUI();
  updateMediaSessionPosition();
}

function seekBy(delta) {
  const engine = state.activeEngine;
  if (!engine) return;
  const dur = engine === 'local' ? LocalEngine.getDuration() : YouTubeEngine.getDuration();
  if (!(dur > 0)) return;
  const time = engine === 'local' ? LocalEngine.getTime() : YouTubeEngine.getTime();
  seekToTime(time + delta);
}

function updateMediaSessionPosition() {
  if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
  if (!state.activeEngine) return;
  const pos = getPlaybackPosition();
  if (!(pos.dur > 0) || !isFinite(pos.dur)) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: pos.dur,
      playbackRate: state.activeEngine === 'local' ? (state.playbackRate || 1) : 1,
      position: clampNum(pos.time || 0, 0, pos.dur),
    });
  } catch (e) {}
}

function updateMediaSessionPlaybackState() {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.playbackState = state.isPlaying
      ? 'playing'
      : (getCurrentTrack() ? 'paused' : 'none');
  } catch (e) {}
}

let progressThrottleAt = 0;

function onTimeUpdate() {
  if (isSeeking) return;
  if (!AppActivity.isForeground()) {
    // Backgrounded: skip progress DOM work and persist the resume spot at a relaxed cadence.
    if (Date.now() - state.lastResumeSaveAt >= 30000) saveCurrentResumePosition(false);
    return;
  }
  if (state.performanceMode) {
    // Performance mode: repaint the time/progress text about once a second instead of 4x.
    const now = Date.now();
    if (now - progressThrottleAt < 1000) {
      saveCurrentResumePosition(false);
      return;
    }
    progressThrottleAt = now;
  }
  updateProgressUI();
  saveCurrentResumePosition(false);
}

function updateProgressUI() {
  const engine = state.activeEngine;
  const bar = $('progressBar');
  if (!engine) {
    $('curTime').textContent = '0:00';
    $('durTime').textContent = '0:00';
    bar.value = 0;
    bar.style.setProperty('--pct', '0%');
    updateNowPlayingPanelProgress(0, 0);
    return;
  }

  const time = engine === 'local' ? LocalEngine.getTime() : YouTubeEngine.getTime();
  const dur  = engine === 'local' ? LocalEngine.getDuration() : YouTubeEngine.getDuration();

  $('curTime').textContent = formatTime(time);

  if (dur > 0) {
    $('durTime').textContent = formatTime(dur);
    const val = Math.max(0, Math.min(1000, Math.round((time / dur) * 1000)));
    if (!isSeeking) {
      bar.value = val;
      bar.style.setProperty('--pct', (val / 10) + '%');
    }
  } else {
    $('durTime').textContent = '0:00';
    if (!isSeeking) {
      bar.value = 0;
      bar.style.setProperty('--pct', '0%');
    }
  }
  updateNowPlayingPanelProgress(time, dur);
  if (state.isPlaying && typeof updateContinueCardProgress === 'function') {
    const current = getCurrentTrack();
    if (current) updateContinueCardProgress(current, time, dur);
  }
  updateMediaSessionPosition();
}

function updateMediaSession(track) {
  if (!('mediaSession' in navigator)) return;
  if (!track) {
    try { navigator.mediaSession.metadata = null; } catch (e) {}
    updateMediaSessionPlaybackState();
    return;
  }
  try {
    const artwork = track.type === 'youtube' && track.videoId
      ? [{ src: ytThumbUrl(track.videoId), sizes: '320x180', type: 'image/jpeg' }]
      : [];
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title || 'Untitled',
      artist: track.artist || '',
      album: 'Monochrome',
      artwork,
    });
  } catch (e) {}
  updateMediaSessionPlaybackState();
  updateMediaSessionPosition();
}

/* ---- Sleep timer ----
   Deadline-scheduled: a single timeout until the fade window starts (re-armed
   once per second only while foregrounded so the visible countdown stays
   fresh), then a slim 250 ms interval for the fade itself. */
let sleepTimerInterval = null;
let sleepTimerTimeout = null;

function formatCountdown(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m + ':' + String(s).padStart(2, '0');
}

function sleepTimerLabel() {
  const st = state.sleepTimer;
  if (!st) return '';
  if (st.mode === 'end') return 'End of track';
  return formatCountdown(st.endsAt - Date.now());
}

function updateSleepTimerUI() {
  const st = state.sleepTimer;
  if (st && st.mode === 'minutes') {
    const remaining = st.endsAt - Date.now();
    if (remaining <= 0) {
      completeSleepTimer('minutes');
      return;
    }
    if (remaining <= st.fadeMs) syncOutputVolume();
  }
  const btn = $('sleepBtn');
  if (btn) {
    const hadFocus = document.activeElement === btn;
    btn.classList.toggle('has-timer', !!st);
    const icon = '<svg class="ico ico-sm" aria-hidden="true"><use href="#i-moon"/></svg>';
    if (st) {
      const label = sleepTimerLabel();
      btn.innerHTML = icon + '<span class="sleep-label">' + escapeHtml(label) + '</span>';
      btn.title = st.mode === 'end' ? 'Sleep timer: stop at end of track' : 'Sleep timer: playing fades out in ' + label;
      btn.setAttribute('aria-label', 'Sleep timer active: ' + (st.mode === 'end' ? 'end of track' : label + ' remaining'));
    } else {
      btn.innerHTML = icon;
      btn.title = 'Sleep timer';
      btn.setAttribute('aria-label', 'Sleep timer');
    }
    if (hadFocus) btn.focus({ preventScroll: true });
  }

  document.querySelectorAll('[data-sleep-preset]').forEach((b) => {
    const mode = b.dataset.sleepPreset;
    let active = false;
    if (st) {
      if (mode === 'end') active = st.mode === 'end';
      else if (st.mode === 'minutes' && Number(mode) === Math.round(st.totalMs / 60000)) active = true;
    } else if (mode === 'off') active = true;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  const status = document.querySelector('[data-sleep-status]');
  if (status) {
    status.textContent = st
      ? (st.mode === 'end' ? 'Stops when the current track finishes.' : 'Fades out over the last ' + Math.round(st.fadeMs / 1000) + ' s · ' + sleepTimerLabel() + ' left')
      : 'No sleep timer set.';
  }
}

function stopSleepTimerInterval() {
  if (sleepTimerInterval) {
    clearInterval(sleepTimerInterval);
    sleepTimerInterval = null;
  }
  if (sleepTimerTimeout) {
    clearTimeout(sleepTimerTimeout);
    sleepTimerTimeout = null;
  }
}

function sleepFadeTick() {
  const st = state.sleepTimer;
  if (!st || st.mode !== 'minutes') {
    stopSleepTimerInterval();
    return;
  }
  const remaining = st.endsAt - Date.now();
  if (remaining <= 0) {
    completeSleepTimer('minutes');
    return;
  }
  if (AppActivity.isForeground()) updateSleepTimerUI();
  else syncOutputVolume();
}

function scheduleSleepTimer() {
  stopSleepTimerInterval();
  const st = state.sleepTimer;
  if (!st || st.mode !== 'minutes') return;
  const remaining = st.endsAt - Date.now();
  if (remaining <= 0) {
    completeSleepTimer('minutes');
    return;
  }
  if (remaining <= st.fadeMs) {
    sleepTimerInterval = setInterval(sleepFadeTick, 250);
    sleepFadeTick();
    return;
  }
  const untilFade = remaining - st.fadeMs;
  const delay = AppActivity.isForeground() ? Math.min(untilFade, 1000) : untilFade;
  sleepTimerTimeout = setTimeout(() => {
    sleepTimerTimeout = null;
    if (AppActivity.isForeground()) updateSleepTimerUI();
    scheduleSleepTimer();
  }, Math.max(50, delay));
}

/* Re-arm the countdown when the window returns to the foreground. */
function syncSleepTimerSchedule() {
  const st = state.sleepTimer;
  if (!st || st.mode !== 'minutes') return;
  scheduleSleepTimer();
  if (AppActivity.isForeground()) updateSleepTimerUI();
}

function startSleepTimer(mode, minutes) {
  if (mode === 'off') {
    const had = !!state.sleepTimer;
    state.sleepTimer = null;
    stopSleepTimerInterval();
    syncOutputVolume();
    updateSleepTimerUI();
    if (had) toast('Sleep timer off');
    return;
  }
  stopSleepTimerInterval();
  if (mode === 'end') {
    state.sleepTimer = { mode: 'end', endsAt: 0, totalMs: 0, fadeMs: SLEEP_FADE_MS };
    toast('Sleep timer: playback stops at the end of this track');
  } else {
    const mins = clampNum(Number(minutes) || 30, 1, 240);
    const totalMs = mins * 60000;
    state.sleepTimer = {
      mode: 'minutes',
      endsAt: Date.now() + totalMs,
      totalMs,
      fadeMs: Math.min(SLEEP_FADE_MS, Math.max(2000, Math.round(totalMs * 0.25))),
    };
    toast('Sleep timer set for ' + mins + ' minute' + (mins === 1 ? '' : 's'));
  }
  syncOutputVolume();
  updateSleepTimerUI();
  scheduleSleepTimer();
}

function completeSleepTimer(reason) {
  const wasActive = !!state.sleepTimer;
  state.sleepTimer = null;
  stopSleepTimerInterval();
  syncOutputVolume();
  if (reason === 'minutes' || reason === 'end') {
    if (state.isPlaying) pausePlayback();
    else updatePlayerUI();
    toast(reason === 'end' ? 'Sleep timer — stopped at the end of the track' : 'Sleep timer ended — playback paused');
  }
  updateSleepTimerUI();
  if (!wasActive) return;
}
