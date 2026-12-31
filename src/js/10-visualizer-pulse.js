'use strict';

/* ============================================================================
   11. VISUALIZER (Monochrome white bars)
   ============================================================================ */
let visualizerRAF = null;
let visualizerData = null;
// Cosmetic bars do not need 60 fps; skipping alternate frames halves software
// compositing work while looking just as smooth in a 44 px canvas.
const VISUALIZER_FRAME_MS = 33;
let visualizerLastDrawMs = 0;

function startVisualizer() {
  if (visualizerRAF) return;
  if (state.performanceMode) return;
  // The visualizer is cosmetic: only animate while audible AND foregrounded.
  if (state.activeEngine !== 'local' || !state.isPlaying || !AppActivity.isForeground()) return;
  const canvas = $('visualizer');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  const draw = (now) => {
    if (state.performanceMode || state.activeEngine !== 'local' || !state.isPlaying || !AppActivity.isForeground()) {
      visualizerRAF = null;
      visualizerLastDrawMs = 0;
      return;
    }
    visualizerRAF = requestAnimationFrame(draw);
    if (visualizerLastDrawMs && now - visualizerLastDrawMs < VISUALIZER_FRAME_MS) return;
    visualizerLastDrawMs = now;
    const analyser = LocalEngine.analyser;
    if (!analyser) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    const binCount = analyser.frequencyBinCount;
    if (!visualizerData || visualizerData.length !== binCount) {
      visualizerData = new Uint8Array(binCount);
    }
    const data = visualizerData;
    analyser.getByteFrequencyData(data);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const count = data.length;
    const barW = canvas.width / count;
    const pal = state.currentPalette;
    const rgb = pal && pal.rgb ? pal.rgb : [255, 255, 255];

    for (let i = 0; i < count; i++) {
      const h = Math.max(2, (data[i] / 255) * canvas.height);
      const alpha = 0.35 + (data[i] / 255) * 0.65;
      ctx.fillStyle = 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + alpha.toFixed(2) + ')';
      ctx.fillRect(i * barW, canvas.height - h, Math.max(1, barW - 1.2), h);
    }
  };

  visualizerLastDrawMs = 0;
  draw(performance.now());
}

/* Stop animating without clearing the canvas (used while backgrounded). */
function pauseVisualizer() {
  if (visualizerRAF) {
    cancelAnimationFrame(visualizerRAF);
    visualizerRAF = null;
  }
  visualizerLastDrawMs = 0;
}

function stopVisualizer() {
  pauseVisualizer();
  clearVisualizerCanvas();
}

function clearVisualizerCanvas() {
  const c = $('visualizer');
  if (!c) return;
  c.getContext('2d').clearRect(0, 0, c.width, c.height);
}

/* ============================================================================
   11b. PULSE ENGINE (Audio-reactive breathing pulse)
   - Local files: real Web Audio bass/kick onset detection via pulseAnalyser
   - YouTube: simulated 4/4 tempo pulse (cross-origin iframe cannot expose audio)
   ============================================================================ */
const PulseEngine = (() => {
  // Simulated 4/4 groove: strong downbeat, light 2, medium 3, soft 4 ("boom . boom . boom").
  const YT_BEAT_PATTERN = [1, 0.55, 0.8, 0.6];
  const REFRACTORY_MS = 170;
  const FLUX_MIN = 0.022;
  const FLUX_MARGIN = 0.012;
  const GATE_TAU = 0.32;             // seconds for the post-onset noise gate to fade
  // Two-stage soft attack: the swell eases in from rest, blooms ~110 ms after the beat
  // and then exhales smoothly, so a beat never reads as a hard on/off flash.
  const ATTACK_TAU_1 = 0.026;
  const ATTACK_TAU_2 = 0.038;
  const DEFAULT_RELEASE_TAU = 0.38;  // exhale length, adapted to the beat spacing
  const PULSE_FRAME_MS = 33;         // ~30 fps cap; the glow does not need 60 Hz
  const root = document.documentElement;

  function isPulseActive() {
    return !!(state.pulseEnabled && !state.performanceMode);
  }

  let rafId = null;
  let freqData = null;
  let prevBass = 0;
  let fluxAvg = 0;
  let fluxGate = 0;
  let localPrimed = false;

  // Beat accent (--pulse-boom): an internal impulse decays exponentially while the
  // visible value chases it through a two-stage soft attack, so beats swell instead of flash.
  let accent = 0;
  let accentTarget = 0;
  let accentStage = 0;
  let releaseTau = DEFAULT_RELEASE_TAU;
  let lastBeatMs = 0;
  let beatInterval = 0;

  // Slow breathing floor (--pulse)
  let breath = 0;

  // Simulated (YouTube) tempo clock
  let ytPhase = 0;
  let ytBeatCount = -1;
  let ytBpm = 0;
  let lastYtTime = 0;
  let wasPlaying = false;

  let publishedBoom = -1;
  let publishedLevel = -1;
  let lastFrameMs = 0;
  let lastTempoReadoutMs = 0;

  // Pulse variables are only consumed inside the player bar and the Now Playing
  // panel, or inside the Focus Mode stage when it is active. Writing them on
  // <html> would restyle the entire app every frame, so scope them to those
  // subtrees instead.
  let pulseScopes = null;
  let pulseFocusEl = null;
  function resetPublishedPulse() {
    publishedBoom = -1;
    publishedLevel = -1;
  }
  function getPulseScopes() {
    if (root.classList.contains('focus-mode')) {
      const focusView = document.getElementById('focusView');
      if (focusView && focusView.style && typeof focusView.style.setProperty === 'function') {
        if (focusView !== pulseFocusEl) {
          pulseFocusEl = focusView;
          resetPublishedPulse();
        }
        return [focusView];
      }
    } else if (pulseFocusEl) {
      pulseFocusEl = null;
      resetPublishedPulse();
    }
    if (!pulseScopes) {
      pulseScopes = [document.querySelector('.player-bar'), document.getElementById('npPanel')]
        .filter((el) => el && el.style && typeof el.style.setProperty === 'function');
      if (!pulseScopes.length) pulseScopes = [root];
    }
    return pulseScopes;
  }

  function writePulseVar(name, value) {
    getPulseScopes().forEach((el) => el.style.setProperty(name, value));
  }

  function intensityFactor() {
    // Focus Mode is a foreground desktop view, not a background/gaming scene:
    // it always pulses at full strength, ignoring the Calm/Balanced/Intense scaling.
    if (root.classList.contains('focus-mode')) return 1;
    return PULSE_INTENSITY[state.pulseIntensity] || 1;
  }

  function publish(b, l, force) {
    // Pulse intensity scales the published amplitudes; envelopes stay identical.
    const factor = intensityFactor();
    const outB = clampNum(b * factor, 0, 1);
    const outL = clampNum(l * factor, 0, 1);
    if (force || Math.abs(outB - publishedBoom) > 0.003 || (outB === 0 && publishedBoom !== 0)) {
      publishedBoom = outB;
      writePulseVar('--pulse-boom', outB === 0 ? '0' : outB.toFixed(3));
    }
    if (force || Math.abs(outL - publishedLevel) > 0.003 || (outL === 0 && publishedLevel !== 0)) {
      publishedLevel = outL;
      writePulseVar('--pulse', outL === 0 ? '0' : outL.toFixed(3));
    }
  }

  function getEstimatedBpm() {
    if (state.activeEngine !== 'local' || !state.isPlaying || !beatInterval) return 0;
    return Math.round(clampNum(60000 / beatInterval, 40, 220));
  }

  function updateTempoReadout(force) {
    const now = performance.now();
    if (!force && now - lastTempoReadoutMs < 250) return;
    lastTempoReadoutMs = now;
    const nodes = document.querySelectorAll('[data-np-tempo]');
    if (!nodes.length) return;
    const bpm = getEstimatedBpm();
    const text = state.activeEngine === 'local'
      ? (bpm ? '~' + bpm + ' BPM' : 'Listening…')
      : '—';
    nodes.forEach((el) => { if (el.textContent !== text) el.textContent = text; });
  }

  function triggerBeat(strength) {
    accentTarget = Math.max(accentTarget, strength);
  }

  function resetHistory() {
    prevBass = 0;
    fluxAvg = 0;
    fluxGate = 0;
    localPrimed = false;
    lastFrameMs = 0;
    lastBeatMs = 0;
    beatInterval = 0;
    releaseTau = DEFAULT_RELEASE_TAU;
    ytPhase = 0;
    ytBeatCount = -1;
    ytBpm = state.pulseBpm;
    lastYtTime = 0;
    wasPlaying = false;
  }

  function stopLoop(zero) {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastFrameMs = 0;
    if (zero) {
      accent = 0;
      accentTarget = 0;
      accentStage = 0;
      breath = 0;
      wasPlaying = false;
      publish(0, 0, true);
    }
  }

  function tick(now) {
    rafId = null;
    if (!isPulseActive()) {
      stopLoop(true);
      return;
    }
    if (!AppActivity.isForeground()) {
      stopLoop(false);
      return;
    }
    if (lastFrameMs && now - lastFrameMs < PULSE_FRAME_MS) {
      rafId = requestAnimationFrame(tick);
      return;
    }

    const dt = lastFrameMs ? Math.min(0.1, Math.max(0.001, (now - lastFrameMs) / 1000)) : 0.016;
    lastFrameMs = now;
    const starting = state.isPlaying && !wasPlaying;
    wasPlaying = state.isPlaying;

    let energyTarget = 0;

    if (state.isPlaying) {
      if (state.activeEngine === 'local' && LocalEngine.pulseAnalyser && LocalEngine.audioCtx) {
        const analyser = LocalEngine.pulseAnalyser;
        const binCount = analyser.frequencyBinCount;
        if (!freqData || freqData.length !== binCount) {
          freqData = new Uint8Array(binCount);
        }
        analyser.getByteFrequencyData(freqData);

        const sampleRate = LocalEngine.audioCtx.sampleRate || 44100;
        const binHz = sampleRate / analyser.fftSize;
        const loBin = Math.max(1, Math.floor(35 / binHz));
        const hiBin = Math.max(loBin, Math.min(binCount - 1, Math.ceil(170 / binHz)));

        let bassSum = 0;
        for (let i = loBin; i <= hiBin; i++) bassSum += freqData[i];
        const curBass = bassSum / ((hiBin - loBin + 1) * 255);

        // Overall musical energy feeds the slow breath: the track inhales and exhales.
        const totalHi = Math.max(loBin, Math.min(binCount - 1, Math.ceil(4000 / binHz)));
        let allSum = 0;
        for (let i = loBin; i <= totalHi; i++) allSum += freqData[i];
        const overall = allSum / ((totalHi - loBin + 1) * 255);
        energyTarget = Math.max(0, Math.min(1, (overall - 0.06) / 0.5));

        // A kick shows up as a sudden upward jump in bass energy. Comparing the level against
        // its own long average misses beats on loud/compressed audio, where the byte spectrum
        // sits near 255 and barely dips between hits, so detect the jump (spectral flux) instead.
        // A decaying noise gate follows every detected hit so kick tails, echoes and spectrum
        // ripple never retrigger as extra false beats.
        fluxGate *= Math.exp(-dt / GATE_TAU);
        if (!localPrimed) {
          localPrimed = true;
          prevBass = curBass;
          fluxAvg = 0;
        } else {
          const flux = curBass - prevBass;
          if (
            curBass > 0.15 &&
            flux > FLUX_MIN &&
            flux > fluxAvg + FLUX_MARGIN &&
            flux > fluxGate &&
            (now - lastBeatMs) >= REFRACTORY_MS
          ) {
            fluxGate = flux * 0.42;
            if (lastBeatMs > 0) {
              const gap = now - lastBeatMs;
              if (gap < 1500) {
                // Adapt the exhale to the track's own tempo so fast songs stay crisp
                // and slow songs keep a long, lush tail.
                beatInterval = beatInterval ? beatInterval + (gap - beatInterval) * 0.3 : gap;
                releaseTau = Math.max(0.2, Math.min(0.48, (beatInterval / 1000) * 0.55));
              } else {
                beatInterval = 0;
              }
            }
            // Gentle hits get a gentler swell; strong kicks reach full strength.
            triggerBeat(Math.max(0.55, Math.min(1, 0.55 + flux * 5)));
            lastBeatMs = now;
          }
          fluxAvg = Math.max(0, fluxAvg + (flux - fluxAvg) * Math.min(1, dt * 4));
          prevBass = curBass;
        }
      } else if (state.activeEngine === 'youtube') {
        // Simulated tempo pulse (YouTube iframe audio is cross-origin and cannot be analysed).
        const t = YouTubeEngine.getTime() || 0;
        // A seek or loop restarts the groove on the downbeat.
        if (Math.abs(t - lastYtTime) > 1.5) {
          ytPhase = 0;
          ytBeatCount = -1;
          ytBpm = state.pulseBpm;
        }
        lastYtTime = t;

        if (starting) {
          // Start every fresh playback on the downbeat so the pulse locks in immediately.
          ytPhase = 0;
          ytBeatCount = 0;
          ytBpm = state.pulseBpm;
          releaseTau = Math.max(0.2, Math.min(0.48, (60 / ytBpm) * 0.58));
          triggerBeat(YT_BEAT_PATTERN[0]);
        } else {
          // Glide the tempo so nudging BPM bends the groove instead of snapping it.
          ytBpm = ytBpm ? ytBpm + (state.pulseBpm - ytBpm) * Math.min(1, dt * 4) : state.pulseBpm;
          const prevBeat = Math.floor(ytPhase);
          ytPhase += dt * (ytBpm / 60);
          if (Math.floor(ytPhase) !== prevBeat) {
            ytBeatCount += 1;
            releaseTau = Math.max(0.2, Math.min(0.48, (60 / ytBpm) * 0.58));
            triggerBeat(YT_BEAT_PATTERN[((ytBeatCount % 4) + 4) % 4]);
          }
        }

        // Breath floor: a smooth swell that carries the glow through the middle of each beat
        // and ebbs as the next beat lands (so the accent and the breath trade places instead
        // of flashing together), plus a gentle 4-bar phrase so it never feels mechanical.
        const wave = 0.5 - 0.5 * Math.cos(Math.PI * 2 * (ytPhase - 0.12));
        const phrase = 0.88 + 0.12 * Math.cos((Math.PI * 2 * ytPhase) / 16);
        energyTarget = (0.18 + 0.6 * wave) * phrase;
      }
    } else {
      // Paused: let everything exhale and settle at rest.
      ytPhase = 0;
      ytBeatCount = -1;
      lastYtTime = 0;
      localPrimed = false;
      prevBass = 0;
      fluxAvg = 0;
      fluxGate = 0;
      lastBeatMs = 0;
      beatInterval = 0;
      releaseTau = DEFAULT_RELEASE_TAU;
      energyTarget = 0;
    }

    // Beat accent: the impulse decays exponentially while the visible swell chases it
    // through a two-stage soft attack. Result: a rounded "whoom" that eases in from rest
    // and peaks ~110 ms after the beat. The rise steps are clamped to ~24 ms so a
    // dropped/janky frame can never turn the swell into a single-frame flash; the decay
    // always uses the real elapsed time.
    accentTarget *= Math.exp(-dt / releaseTau);
    if (accentTarget < 0.001) accentTarget = 0;
    const riseDt = Math.min(dt, 0.024);
    accentStage += (accentTarget - accentStage) * (1 - Math.exp(-riseDt / ATTACK_TAU_1));
    accent += (accentStage - accent) * (1 - Math.exp(-riseDt / ATTACK_TAU_2));
    if (accent < 0.0015 && accentStage < 0.0015 && accentTarget === 0) {
      accent = 0;
      accentStage = 0;
    }

    // Slow breath: inhale a little quicker than the exhale; fully settles when paused.
    const breathTau = energyTarget > breath ? 0.3 : state.isPlaying ? 0.7 : 0.28;
    breath += (energyTarget - breath) * (1 - Math.exp(-dt / breathTau));
    if (!state.isPlaying && breath < 0.0015) breath = 0;

    accent = Math.max(0, Math.min(1, accent));
    breath = Math.max(0, Math.min(1, breath));

    if (!state.isPlaying && accent === 0 && breath === 0) {
      publish(0, 0, true);
      return;
    }

    publish(accent, breath, false);
    updateTempoReadout(false);
    rafId = requestAnimationFrame(tick);
  }

  function onPlaybackChange() {
    root.classList.toggle('pulse-on', isPulseActive());
    if (!isPulseActive()) {
      stopLoop(true);
      return;
    }
    if (!AppActivity.isForeground()) {
      stopLoop(false);
      return;
    }
    if (!state.isPlaying) {
      wasPlaying = false;
    }
    // Keep the loop alive briefly after pausing so the glow exhales smoothly.
    if ((state.isPlaying || accent > 0 || accentTarget > 0 || breath > 0) && !rafId) {
      lastFrameMs = 0;
      rafId = requestAnimationFrame(tick);
    }
  }

  function setEnabled(enabled) {
    state.pulseEnabled = !!enabled;
    saveSetting('pulseEnabled', state.pulseEnabled);
    root.classList.toggle('pulse-on', isPulseActive());
    syncPulseButtonsUI();
    if (!isPulseActive()) {
      stopLoop(true);
    } else {
      resetHistory();
      onPlaybackChange();
    }
  }

  function setBpm(bpm, opts) {
    opts = opts || {};
    state.pulseBpm = clampNum(Math.round(bpm), 60, 180);
    if (opts.persistDefault !== false) {
      state.pulseDefaultBpm = state.pulseBpm;
      saveSetting('pulseBpm', state.pulseBpm);
    }
  }

  function setIntensity(level) {
    if (!PULSE_INTENSITY[level]) return;
    state.pulseIntensity = level;
    saveSetting('pulseIntensity', level);
    updateTempoReadout(true);
  }

  function onActivityChange() {
    if (!AppActivity.isForeground()) {
      stopLoop(false);
    } else {
      resetHistory();
      onPlaybackChange();
    }
  }

  return {
    onPlaybackChange, setEnabled, setBpm, setIntensity, onActivityChange,
    resetHistory, getEstimatedBpm, updateTempoReadout,
  };
})();

// The detected-tempo readout should keep updating even when the pulse is disabled
// (the pulse animation loop stops in that case).
let tempoReadoutTimer = null;

function syncTempoReadoutLoop() {
  const shouldRun = !!(state.isPlaying && state.activeEngine === 'local' && AppActivity.isForeground() && !state.performanceMode);
  if (shouldRun && !tempoReadoutTimer) {
    tempoReadoutTimer = setInterval(() => PulseEngine.updateTempoReadout(true), 500);
  } else if (!shouldRun && tempoReadoutTimer) {
    clearInterval(tempoReadoutTimer);
    tempoReadoutTimer = null;
  }
}

/* Performance mode pauses every cosmetic animation even while focused, leaving
   only playback and the static UI. Useful while gaming or sharing the screen. */
function applyPerformanceMode() {
  const perf = !!state.performanceMode;
  document.documentElement.classList.toggle('perf-mode', perf);
  document.documentElement.classList.toggle('pulse-on', !!state.pulseEnabled && !perf);
  // Drop the Web Audio analysers too: they keep processing audio while connected
  // even when no pulse/visualizer loop is reading them.
  if (typeof LocalEngine !== 'undefined' && typeof LocalEngine.setAnalysisEnabled === 'function') {
    LocalEngine.setAnalysisEnabled(!perf && AppActivity.isForeground());
  }
  if (perf) {
    stopVisualizer();
  } else if (state.activeEngine === 'local' && state.isPlaying && AppActivity.isForeground()) {
    startVisualizer();
  }
  PulseEngine.onPlaybackChange();
  syncTempoReadoutLoop();
}

function setPerformanceMode(enabled) {
  state.performanceMode = !!enabled;
  saveSetting('performanceMode', state.performanceMode);
  applyPerformanceMode();
}

/* ---- Pulse tempo memory + tap tempo (YouTube streams) ---- */
function getRememberedBpmForTrack(track) {
  if (!track || track.type !== 'youtube') return null;
  if (typeof track.pulseBpm === 'number' && track.pulseBpm > 0) return clampNum(Math.round(track.pulseBpm), 60, 180);
  if (track.youtubeSourceId) {
    const src = state.youtubeSources.get(track.youtubeSourceId);
    if (src && typeof src.pulseBpm === 'number' && src.pulseBpm > 0) return clampNum(Math.round(src.pulseBpm), 60, 180);
  }
  return null;
}

function applyRememberedBpm(track) {
  if (!track || track.type !== 'youtube') return;
  const remembered = getRememberedBpmForTrack(track);
  const bpm = remembered || state.pulseDefaultBpm || 100;
  PulseEngine.setBpm(bpm, { persistDefault: false });
}

function hasRememberedBpm(track) {
  return getRememberedBpmForTrack(track) !== null;
}

function rememberBpmForCurrentTrack(bpm) {
  const track = getCurrentTrack();
  if (!track || track.type !== 'youtube') return;
  const value = clampNum(Math.round(bpm), 60, 180);
  track.pulseBpm = value;
  saveTrack(track);
  if (track.youtubeSourceId) {
    const src = state.youtubeSources.get(track.youtubeSourceId);
    if (src) {
      src.pulseBpm = value;
      saveYouTubeSource(src);
    }
  }
}

function updateNowPlayingBpmDisplays(bpm) {
  document.querySelectorAll('[data-np-bpm-val]').forEach((el) => {
    el.textContent = bpm + ' BPM';
  });
  const track = getCurrentTrack();
  if (track && track.type === 'youtube' && hasRememberedBpm(track)) {
    const note = 'Remembered for this ' + (track.youtubeSourceId ? 'playlist' : 'track') + ' — tap T to re-lock.';
    document.querySelectorAll('[data-np-bpm-note]').forEach((el) => { el.textContent = note; });
  }
}

function setActiveYtBpm(bpm) {
  const track = getCurrentTrack();
  if (!track || track.type !== 'youtube') return;
  PulseEngine.setBpm(bpm, { persistDefault: false });
  const value = state.pulseBpm;
  rememberBpmForCurrentTrack(value);
  updateNowPlayingBpmDisplays(value);
}

let tapTimes = [];
let tapFlashTimer = null;

function flashTapButtons() {
  document.querySelectorAll('[data-np-action="tap"]').forEach((b) => b.classList.add('tapped'));
  clearTimeout(tapFlashTimer);
  tapFlashTimer = setTimeout(() => {
    document.querySelectorAll('[data-np-action="tap"]').forEach((b) => b.classList.remove('tapped'));
  }, 140);
}

function handleTapTempo() {
  const track = getCurrentTrack();
  if (!track || track.type !== 'youtube') {
    toast('Tap tempo is for YouTube streams — local files use real beat detection');
    return;
  }
  const now = performance.now();
  if (tapTimes.length && now - tapTimes[tapTimes.length - 1] > 2000) tapTimes = [];
  tapTimes.push(now);
  if (tapTimes.length > 9) tapTimes.shift();
  flashTapButtons();

  if (tapTimes.length < 2) {
    toast('Tap the T key or button on each beat…');
    return;
  }
  const intervals = [];
  for (let i = 1; i < tapTimes.length; i++) intervals.push(tapTimes[i] - tapTimes[i - 1]);
  const sorted = intervals.slice().sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const usable = intervals.filter((v) => Math.abs(v - median) <= median * 0.35);
  const avg = usable.reduce((a, b) => a + b, 0) / Math.max(1, usable.length);
  const bpm = clampNum(Math.round(60000 / avg), 60, 180);
  setActiveYtBpm(bpm);
  if (tapTimes.length === 2) {
    toast('Tempo locked at ' + bpm + ' BPM — keep tapping (T) to refine');
  }
}
