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

  init() {
    if (this._initialized) return;
    this._initialized = true;
    this.audio = new Audio();
    this.audio.preload = 'auto';

    this.audio.addEventListener('ended', () => onTrackEnded());
    this.audio.addEventListener('timeupdate', () => onTimeUpdate());
    this.audio.addEventListener('loadedmetadata', () => {
      if (this._pendingSeek > 0) {
        const target = this._pendingSeek;
        this._pendingSeek = 0;
        try {
          const d = this.audio.duration;
          this.audio.currentTime = (isFinite(d) && d > 0) ? Math.min(target, Math.max(0, d - 1)) : target;
        } catch (e) {}
      }
      onTimeUpdate();
      const track = state.tracks.get(this.currentTrackId);
      if (track && (!track.duration || !isFinite(track.duration))) {
        const d = this.audio.duration;
        if (isFinite(d) && d > 0) {
          track.duration = d;
          saveTrack(track);
          renderContent();
        }
      }
    });
    this.audio.addEventListener('error', () => {
      const track = state.tracks.get(this.currentTrackId);
      toast('Could not play: ' + (track ? track.title : 'unknown'), 'error');
      setTimeout(() => onTrackEnded(), 1000);
    });
  },

  async play(track, startAt) {
    if (!track || !track.blob) return;
    this.setPlaybackRate(state.playbackRate || 1);

    if (this.currentTrackId === track.id) {
      if (this.audio.ended) this.audio.currentTime = 0;
      this.ensureAudioContext();
      try { await this.audio.play(); } catch (e) {
        toast('Playback failed: ' + (e.message || 'error'), 'error');
      }
      return;
    }

    this._pendingSeek = (startAt && startAt > 0) ? startAt : 0;
    if (this.audio.src && this.audio.src.startsWith('blob:')) {
      URL.revokeObjectURL(this.audio.src);
    }
    this.audio.src = URL.createObjectURL(track.blob);
    // Loading a new source resets playbackRate to defaultPlaybackRate, so re-apply it here.
    this.setPlaybackRate(state.playbackRate || 1);
    this.currentTrackId = track.id;
    this.ensureAudioContext();

    try { await this.audio.play(); } catch (e) {
      toast('Playback failed: ' + (e.message || 'error'), 'error');
    }
  },

  ensureAudioContext() {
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
  seek(sec) {
    if (this.audio && isFinite(sec)) {
      try { this.audio.currentTime = sec; } catch (e) {}
    }
  },
  getTime() { return (this.audio && this.audio.currentTime) || 0; },
  getDuration() {
    if (!this.audio) return 0;
    const d = this.audio.duration;
    return isFinite(d) ? d : 0;
  },
  setVolume(v) { if (this.audio) this.audio.volume = Math.max(0, Math.min(1, v)); },
  setMuted(m) { if (this.audio) this.audio.muted = !!m; },
};
