'use strict';

/* ============================================================================
   5. YOUTUBE IFRAME API LOADER & ENGINE
   ============================================================================ */
let ytApiPromise = null;

function loadYouTubeIframeApi() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      ytApiPromise = null;
      reject(new Error('YouTube API load timeout'));
    }, 15000);

    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prev === 'function') {
        try { prev(); } catch (e) {}
      }
      clearTimeout(timeout);
      resolve();
    };

    const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    if (!existing) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.onerror = () => {
        clearTimeout(timeout);
        ytApiPromise = null;
        reject(new Error('Failed to load YouTube API script'));
      };
      document.head.appendChild(tag);
    }
  });

  return ytApiPromise;
}

const YouTubeEngine = {
  player: null,
  ready: false,
  readyPromise: null,
  currentTrackId: null,
  progressTimer: null,
  session: 0,       // bumped by unload() so in-flight player creation is dropped
  playSeq: 0,       // bumped by play()/unload() so stale awaits bail out
  _pendingResolve: null,
  _pendingReject: null,

  /* The iframe player is created on demand and destroyed again by unload(),
     so no YouTube process, network activity or iframe stays resident while the
     app is idle, paused, or playing local files. */
  ensurePlayer() {
    if (this.player && this.ready) return Promise.resolve(this.player);
    if (this.readyPromise) return this.readyPromise;

    const session = this.session;
    this.readyPromise = new Promise((resolve, reject) => {
      const settleResolve = (value) => {
        if (this._pendingResolve === resolve) {
          this._pendingResolve = null;
          this._pendingReject = null;
          this.readyPromise = null;
        }
        resolve(value);
      };
      const settleReject = (err) => {
        if (this._pendingResolve === resolve) {
          this._pendingResolve = null;
          this._pendingReject = null;
          this.readyPromise = null;
        }
        reject(err);
      };
      this._pendingResolve = resolve;
      this._pendingReject = reject;
      loadYouTubeIframeApi().then(
        () => {
          if (session !== this.session) {
            settleResolve(null);
            return;
          }
          try {
            this.createPlayer(session, settleResolve, settleReject);
          } catch (e) {
            settleReject(e);
          }
        },
        (e) => settleReject(e)
      );
    });
    return this.readyPromise;
  },

  createPlayer(session, resolve, reject) {
    const host = $('ytPlayerHost');
    if (!host) {
      resolve(null);
      return;
    }

    const playerVars = {
      playsinline: 1,
      controls: 0,
      disablekb: 1,
      modestbranding: 1,
      rel: 0,
      fs: 0,
    };
    const origin = window.location.origin;
    if (origin && origin !== 'null') playerVars.origin = origin;

    const ref = { player: null };
    let player;
    try {
      player = new YT.Player('ytPlayerHost', {
        height: '100%',
        width: '100%',
        playerVars,
        events: {
          onReady: () => {
            if (session !== this.session || !ref.player || this.player !== ref.player) {
              try { if (ref.player) ref.player.destroy(); } catch (e) {}
              resolve(null);
              return;
            }
            this.ready = true;
            resolve(ref.player);
          },
          onStateChange: (e) => { if (ref.player && this.player === ref.player) this.handleStateChange(e); },
          onError: (e) => { if (ref.player && this.player === ref.player) this.handleError(e); },
        },
      });
    } catch (e) {
      console.error('YT player creation failed:', e);
      reject(e);
      return;
    }
    ref.player = player;
    this.player = player;
    if (session !== this.session) {
      // unload() raced with construction: drop the orphaned player.
      this.player = null;
      try { player.destroy(); } catch (e) {}
      resolve(null);
    }
  },

  /* Destroy the iframe player and restore the empty host element. */
  unload() {
    this.session++;
    this.playSeq++;
    this.stopProgressLoop();
    const pending = this._pendingResolve;
    this._pendingResolve = null;
    this._pendingReject = null;
    this.readyPromise = null;
    this.ready = false;
    this.currentTrackId = null;
    if (pending) {
      try { pending(null); } catch (e) {}
    }
    const player = this.player;
    this.player = null;
    if (player && typeof player.destroy === 'function') {
      try { player.destroy(); } catch (e) {}
    }
    this.resetHost();
    const preview = $('videoPreview');
    if (preview) preview.classList.add('hidden');
  },

  resetHost() {
    const inner = $('videoPreviewInner');
    if (!inner) return;
    inner.innerHTML = '<div id="ytPlayerHost"></div>';
  },

  handleStateChange(e) {
    if (!window.YT) return;
    const S = YT.PlayerState;
    if (e.data === S.ENDED) {
      onTrackEnded();
    } else if (e.data === S.PLAYING) {
      state.isPlaying = true;
      updatePlayerUI();
      this.startProgressLoop();
      this.backfillCurrentTrackInfo();
    } else if (e.data === S.PAUSED) {
      state.isPlaying = false;
      updatePlayerUI();
      this.stopProgressLoop();
    }
  },

  handleError(e) {
    const msgs = {
      2:   'Invalid video ID',
      5:   'HTML5 player error',
      100: 'Video not found or private',
      101: 'Embedding not allowed for this video',
      150: 'Embedding not allowed for this video',
    };
    toast('YouTube: ' + (msgs[e.data] || ('Error ' + e.data)), 'error');
    setTimeout(() => onTrackEnded(), 1400);
  },

  async play(track, startAt) {
    if (!track || !track.videoId) return;
    const seq = ++this.playSeq;
    let player;
    try {
      player = await this.ensurePlayer();
    } catch (e) {
      player = null;
    }
    if (seq !== this.playSeq) return;
    if (!player || !this.player || !this.ready) {
      toast('YouTube player unavailable', 'error');
      return;
    }

    this.currentTrackId = track.id;
    const start = Math.max(0, Math.floor(startAt || 0));

    if (track.youtubePlaylistId && typeof track.youtubePlaylistIndex === 'number') {
      this.player.loadPlaylist({
        list: track.youtubePlaylistId,
        listType: 'playlist',
        index: track.youtubePlaylistIndex,
        startSeconds: start,
      });
    } else {
      this.player.loadVideoById({ videoId: track.videoId, startSeconds: start });
    }

    const vol = state.muted ? 0 : Math.round(state.volume * 100);
    try { this.player.setVolume(vol); } catch (e) {}
    try {
      if (state.muted) this.player.mute();
      else this.player.unMute();
    } catch (e) {}

    const preview = $('videoPreview');
    if (preview) preview.classList.toggle('hidden', !state.videoPreviewVisible);
  },

  backfillCurrentTrackInfo() {
    setTimeout(() => {
      if (!this.player || !this.player.getVideoData) return;
      const track = state.tracks.get(this.currentTrackId);
      if (!track) return;

      try {
        const data = this.player.getVideoData();
        if (data && data.title) {
          const isPlaceholder =
            track.title.startsWith('Track ') || track.title === 'YouTube Video';
          if (isPlaceholder) {
            track.title = data.title;
            track.artist = data.author || 'YouTube';
            track.thumbnail = ytThumbUrl(track.videoId);
            saveTrack(track);
            updatePlayerUI();
            renderContent();
          }
        }
      } catch (e) {}

      try {
        const dur = this.player.getDuration();
        if (dur > 0 && (!track.duration || Math.abs(track.duration - dur) > 1)) {
          track.duration = dur;
          saveTrack(track);
          renderContent();
        }
      } catch (e) {}
    }, 800);
  },

  pause() {
    if (this.player && this.player.pauseVideo) {
      try { this.player.pauseVideo(); } catch (e) {}
    }
    this.stopProgressLoop();
  },

  seek(sec) {
    if (this.player && this.player.seekTo) {
      try { this.player.seekTo(sec, true); } catch (e) {}
    }
  },

  getTime() {
    if (this.player && this.player.getCurrentTime) {
      try { return this.player.getCurrentTime() || 0; } catch (e) { return 0; }
    }
    return 0;
  },

  getDuration() {
    if (this.player && this.player.getDuration) {
      try { return this.player.getDuration() || 0; } catch (e) { return 0; }
    }
    return 0;
  },

  setVolume(v) {
    if (this.player && this.player.setVolume) {
      try { this.player.setVolume(Math.round(v * 100)); } catch (e) {}
    }
  },

  setMuted(m) {
    if (this.player && this.player.mute && this.player.unMute) {
      try {
        if (m) this.player.mute(); else this.player.unMute();
      } catch (e) {}
    }
  },

  startProgressLoop() {
    this.stopProgressLoop();
    if (!AppActivity.isForeground()) return;
    this.progressTimer = setInterval(() => onTimeUpdate(), 250);
  },

  stopProgressLoop() {
    if (this.progressTimer) {
      clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
  },

  onActivityChange() {
    const active = state.isPlaying && state.activeEngine === 'youtube';
    if (active && AppActivity.isForeground()) {
      if (!this.progressTimer) this.startProgressLoop();
    } else {
      this.stopProgressLoop();
    }
  },
};
