'use strict';

/* ============================================================================
   4. LOCAL AUDIO ENGINE
   ============================================================================ */
const LocalEngine = {
  audio: null,
  audioCtx: null,
  analyser: null,
  pulseAnalyser: null,
  eqFilters: null,
  source: null,
  currentTrackId: null,
  analysisEnabled: true,
  _analysisConnected: false,
  _eqBypassed: null,
  _initialized: false,
  _pendingSeek: 0,
  _released: false,
  _releasedTime: 0,
  _releasedDuration: 0,
  _objectUrl: null,
  volume: 1,
  muted: false,

  init() {
    if (this._initialized) return;
    this._initialized = true;
    // The media element and audio graph are created on first playback so an idle
    // or YouTube-only session never initialises local audio resources.
    this.setVolume(state.volume);
    this.setMuted(state.muted);
  },

  _createAudio() {
    const audio = new Audio();
    audio.preload = 'auto';
    audio.volume = Math.max(0, Math.min(1, Number(this.volume) || 0));
    audio.muted = !!this.muted;

    audio.addEventListener('ended', () => {
      if (this.audio !== audio) return;
      onTrackEnded();
    });
    audio.addEventListener('timeupdate', () => {
      if (this.audio !== audio) return;
      onTimeUpdate();
    });
    audio.addEventListener('loadedmetadata', () => {
      if (this.audio !== audio) return;
      if (this._pendingSeek > 0) {
        const target = this._pendingSeek;
        this._pendingSeek = 0;
        try {
          const d = audio.duration;
          audio.currentTime = (isFinite(d) && d > 0) ? Math.min(target, Math.max(0, d - 1)) : target;
        } catch (e) {}
      }
      onTimeUpdate();
      const track = state.tracks.get(this.currentTrackId);
      if (track && (!track.duration || !isFinite(track.duration))) {
        const d = audio.duration;
        if (isFinite(d) && d > 0) {
          track.duration = d;
          saveTrack(track);
          renderContent();
        }
      }
    });
    audio.addEventListener('error', () => {
      if (this.audio !== audio || !audio.src) return;
      const track = state.tracks.get(this.currentTrackId);
      toast('Could not play: ' + (track ? track.title : 'unknown'), 'error');
      setTimeout(() => onTrackEnded(), 1000);
    });

    this.audio = audio;
    this._released = false;
  },

  async play(track, startAt) {
    if (!track || !track.blob) return;

    // Same loaded track: the media element and audio graph are still alive.
    if (!this._released && this.audio && this.currentTrackId === track.id) {
      this.setPlaybackRate(state.playbackRate || 1);
      if (this.audio.ended) this.audio.currentTime = 0;
      this.ensureAudioContext();
      try { await this.audio.play(); } catch (e) {
        toast('Playback failed: ' + (e.message || 'error'), 'error');
      }
      return;
    }

    // After release() the old media element and AudioContext are gone; build fresh ones.
    if (!this.audio) this._createAudio();
    this._released = false;
    this._releasedTime = 0;
    this._releasedDuration = 0;
    this._pendingSeek = (startAt && startAt > 0) ? startAt : 0;
    if (this._objectUrl) {
      try { URL.revokeObjectURL(this._objectUrl); } catch (e) {}
      this._objectUrl = null;
    }
    this._objectUrl = URL.createObjectURL(track.blob);
    this.audio.src = this._objectUrl;
    // Loading a new source resets playbackRate to defaultPlaybackRate, so re-apply it here.
    this.setPlaybackRate(state.playbackRate || 1);
    this.currentTrackId = track.id;
    this.ensureAudioContext();

    try { await this.audio.play(); } catch (e) {
      toast('Playback failed: ' + (e.message || 'error'), 'error');
    }
  },

  // Idle teardown: pause frees the decoder buffers, blob URL, and Web Audio graph
  // while keeping the paused position/duration available to the UI.
  release() {
    if (this._released && !this.audio && !this.audioCtx) return;
    const audio = this.audio;
    if (audio) {
      const time = Number(audio.currentTime);
      if (isFinite(time) && time >= 0) this._releasedTime = time;
      const duration = Number(audio.duration);
      if (isFinite(duration) && duration > 0) this._releasedDuration = duration;
      try { audio.pause(); } catch (e) {}
      try {
        audio.removeAttribute('src');
        audio.load();
      } catch (e) {}
    }
    if (this._objectUrl) {
      try { URL.revokeObjectURL(this._objectUrl); } catch (e) {}
      this._objectUrl = null;
    }
    this.audio = null;
    this._released = true;
    if (this.audioCtx) {
      const ctx = this.audioCtx;
      try {
        if (typeof ctx.close === 'function') ctx.close().catch(() => {});
      } catch (e) {}
    }
    this.audioCtx = null;
    this.analyser = null;
    this.pulseAnalyser = null;
    this.eqFilters = null;
    this.source = null;
    this._analysisConnected = false;
    this._eqBypassed = null;
  },

  ensureAudioContext() {
    if (!this.audio) this._createAudio();
    if (!this.audioCtx) {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.audioCtx = new AC();
        this.source = this.audioCtx.createMediaElementSource(this.audio);
        this.analyser = this.audioCtx.createAnalyser();
        this.analyser.fftSize = 64;
        this.analyser.smoothingTimeConstant = 0.78;
        // Both analysers tap the source directly, before the optional EQ chain, so the
        // pulse and visualiser keep reacting to the unmodified track. They are only
        // connected while the window is foregrounded (see setAnalysisEnabled).
        this.pulseAnalyser = this.audioCtx.createAnalyser();
        // Keep ~45 Hz per bin at every device sample rate (1024 @ 44.1/48 kHz, 4096 @ 192 kHz)
        // so kick energy in the bass band is measured consistently for the pulse engine.
        const pulseFft = Math.max(1024, Math.min(4096, Math.pow(2, Math.round(Math.log2((this.audioCtx.sampleRate || 48000) / 45)))));
        this.pulseAnalyser.fftSize = pulseFft;
        this.pulseAnalyser.smoothingTimeConstant = 0.45;

        // 5-band graphic EQ -> destination. Default gains are 0 dB (completely transparent).
        this.eqFilters = EQ_FREQS.map((freq, i) => {
          const f = this.audioCtx.createBiquadFilter();
          if (i === 0) f.type = 'lowshelf';
          else if (i === EQ_FREQS.length - 1) f.type = 'highshelf';
          else { f.type = 'peaking'; f.Q.value = 1.0; }
          f.frequency.value = freq;
          f.gain.value = 0;
          return f;
        });
        for (let i = 0; i < this.eqFilters.length - 1; i++) {
          this.eqFilters[i].connect(this.eqFilters[i + 1]);
        }
        this.eqFilters[this.eqFilters.length - 1].connect(this.audioCtx.destination);
        this._analysisConnected = false;
        this._eqBypassed = null;
        this.applyEq();
      } catch (e) {
        this.audioCtx = null;
        this.analyser = null;
        this.pulseAnalyser = null;
        this.eqFilters = null;
        this._analysisConnected = false;
        this._eqBypassed = null;
      }
    }
    if (this.audioCtx) {
      if (this.audioCtx.state === 'suspended') {
        this.audioCtx.resume().catch(() => {});
      }
      this.setAnalysisEnabled(this.analysisEnabled);
    }
  },

  applyEq() {
    if (!this.eqFilters) return;
    const bands = Array.isArray(state.eqBands) ? state.eqBands : [0, 0, 0, 0, 0];
    this.eqFilters.forEach((f, i) => {
      try { f.gain.value = clampNum(Number(bands[i]) || 0, -12, 12); } catch (e) {}
    });
    this.syncEqRouting();
  },

  // Flat EQ is routed straight to the destination so five biquad filters do not run
  // during the common transparent case. Non-flat bands use the EQ chain.
  syncEqRouting() {
    if (!this.source || !this.audioCtx || !this.eqFilters || !this.eqFilters.length) return;
    const bypass = this.eqFilters.every((f) => {
      try { return f.gain.value === 0; } catch (e) { return false; }
    });
    if (this._eqBypassed === bypass) return;
    if (bypass) {
      if (this._eqBypassed === false) {
        try { this.source.disconnect(this.eqFilters[0]); } catch (e) {}
      }
      this.source.connect(this.audioCtx.destination);
    } else {
      if (this._eqBypassed === true) {
        try { this.source.disconnect(this.audioCtx.destination); } catch (e) {}
      }
      this.source.connect(this.eqFilters[0]);
    }
    this._eqBypassed = bypass;
  },

  // Analyser nodes pull audio through the graph even when nothing reads them.
  // Disconnecting them in the background keeps local playback quiet while audio continues.
  setAnalysisEnabled(enabled) {
    this.analysisEnabled = !!enabled;
    if (!this.source || !this.analyser || !this.pulseAnalyser) return;
    if (this._analysisConnected === this.analysisEnabled) return;
    if (this.analysisEnabled) {
      try {
        this.source.connect(this.analyser);
        this.source.connect(this.pulseAnalyser);
        this._analysisConnected = true;
      } catch (e) {}
    } else {
      try { this.source.disconnect(this.analyser); } catch (e) {}
      try { this.source.disconnect(this.pulseAnalyser); } catch (e) {}
      this._analysisConnected = false;
    }
  },

  setPlaybackRate(rate) {
    if (!this.audio) return;
    const r = clampNum(Number(rate) || 1, 0.5, 2.5);
    try { this.audio.defaultPlaybackRate = r; this.audio.playbackRate = r; } catch (e) {}
  },

  pause() { if (this.audio) this.audio.pause(); },
  isReleased() { return !this.audio; },
  seek(sec) {
    if (!isFinite(sec)) return;
    if (this.audio) {
      try { this.audio.currentTime = sec; } catch (e) {}
      return;
    }
    const max = this._releasedDuration > 0 ? this._releasedDuration : sec;
    this._releasedTime = clampNum(sec, 0, max);
  },
  getTime() {
    if (!this.audio) return this._releasedTime || 0;
    return this.audio.currentTime || 0;
  },
  getDuration() {
    if (this.audio) {
      const d = this.audio.duration;
      if (isFinite(d) && d > 0) return d;
    }
    return this._releasedDuration || 0;
  },
  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, Number(v) || 0));
    if (this.audio) this.audio.volume = this.volume;
  },
  setMuted(m) {
    this.muted = !!m;
    if (this.audio) this.audio.muted = this.muted;
  },
};
