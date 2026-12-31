'use strict';

/* ============================================================================
   1. CONSTANTS & STATE
   ============================================================================ */
const DB_NAME    = 'tuneflow-db';
const DB_VERSION = 1;
const SUPPORTED_AUDIO_EXTS = ['mp3', 'wav', 'ogg', 'flac'];
const PULSE_INTENSITY = { calm: 0.55, balanced: 1, intense: 1.35 };
const PULSE_INTENSITY_CYCLE = ['calm', 'balanced', 'intense'];
const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2];
const EQ_PRESETS = {
  flat:    { label: 'Flat',    bands: [0, 0, 0, 0, 0] },
  bass:    { label: 'Bass',    bands: [6, 4, 0, -1, 1] },
  vocal:   { label: 'Vocal',   bands: [-2, 0, 4, 3, 1] },
  treble:  { label: 'Treble',  bands: [0, -1, 0, 4, 6] },
  warm:    { label: 'Warm',    bands: [3, 2, 1, -1, -2] },
};
const EQ_FREQS = [60, 230, 910, 3600, 14000];
const REDUCED_MOTION = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

const state = {
  db:              null,
  tracks:          new Map(),  // id -> track
  playlists:       new Map(),  // id -> { id, name, trackIds[], createdAt }
  youtubeSources:  new Map(),  // id -> { id, playlistId, title, videoIds[] }
  queue:           [],         // array of track IDs
  queueIndex:      -1,
  currentTrackId:  null,
  isPlaying:       false,
  shuffle:         false,
  repeat:          'off',      // 'off' | 'all' | 'one'
  volume:          0.8,
  muted:           false,
  view:            'library',
  libraryFilter:   'all',      // 'all' | 'local' | 'youtube'
  currentPlaylistId: null,
  search:          '',
  activeEngine:    null,       // 'local' | 'youtube' | null
  videoPreviewVisible: false,
  queueOpen:       false,
  focusTimer:      null,
  youtubeSourceId: null,       // selected YouTube playlist banner
  currentPalette:  null,       // palette of the current track (for visualizer, etc.)
  playStartedAt:   0,
  lastResumeSaveAt: 0,
  pulseEnabled:    true,
  pulseBpm:        100,
  pulseDefaultBpm: 100,        // global fallback tempo for YouTube streams without a remembered BPM
  pulseIntensity:  REDUCED_MOTION.matches ? 'calm' : 'balanced',
  performanceMode: false,      // pauses visualizer + pulse even while focused
  closeToTray:     true,       // closing the window hides it to the tray (desktop)
  launchAtStartup: false,      // Windows Run entry (queried from the desktop shell)
  librarySort:     'added',    // 'added' | 'title' | 'artist' | 'duration' | 'played'
  selectionMode:   false,
  selectedTrackIds: new Set(),
  playbackRate:    1,
  eqPreset:        'flat',
  eqBands:         [0, 0, 0, 0, 0],
  sleepTimer:      null,       // { mode: 'minutes'|'end', endsAt, totalMs, fadeMs }
  importTask:      null,       // { id, label, detail, current, total }
  storageInfo:     null,       // { persistent, usage, quota }
};

/* ============================================================================
   1b. APP ACTIVITY — foreground vs unfocused/background window
   Playback keeps running in the background, but visual-only work (visualizer,
   pulse, progress DOM, countdown text) is paused while the window is unfocused
   or hidden. `html.app-inactive` mirrors the state for CSS animations.
   ============================================================================ */
const AppActivity = (() => {
  const listeners = new Set();
  let focused = true;
  let visible = typeof document.hidden === 'boolean' ? !document.hidden : true;
  let active = true;
  let initialized = false;
  let nativeFocus = false;

  function refresh(notify) {
    const next = focused && visible;
    const changed = next !== active;
    active = next;
    document.documentElement.classList.toggle('app-inactive', !active);
    if (changed && notify) {
      listeners.forEach((fn) => {
        try { fn(active); } catch (e) { console.error('Activity handler failed:', e); }
      });
    }
  }

  function init(onChange) {
    if (initialized) {
      if (onChange) listeners.add(onChange);
      return;
    }
    initialized = true;
    if (onChange) listeners.add(onChange);
    focused = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
    visible = !document.hidden;
    // The desktop shell reports real OS window focus. WebView2's document.hasFocus()
    // can stay true when the app launches unfocused, so the native signal wins once seen.
    if (typeof window.__MONOCHROME_NATIVE_FOCUS__ === 'boolean') {
      nativeFocus = true;
      focused = window.__MONOCHROME_NATIVE_FOCUS__;
    }
    refresh(false);
    window.addEventListener('monochrome-focus', (event) => {
      if (!event || typeof event.detail !== 'boolean') return;
      nativeFocus = true;
      focused = event.detail;
      refresh(true);
    });
    window.addEventListener('focus', () => {
      if (nativeFocus) return;
      focused = true;
      refresh(true);
    });
    window.addEventListener('blur', () => {
      if (nativeFocus) return;
      focused = false;
      refresh(true);
    });
    document.addEventListener('visibilitychange', () => {
      visible = !document.hidden;
      refresh(true);
    });
  }

  function isForeground() {
    return active && visible && !document.hidden;
  }

  return { init, isForeground };
})();

/* ============================================================================
   2. DOM & FORMAT UTILITIES
   ============================================================================ */
function $(id) { return document.getElementById(id); }

function escapeHtml(str) {
  if (str == null) return '';
  return String(str).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function formatTime(seconds) {
  if (!isFinite(seconds) || seconds < 0) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return m + ':' + String(s).padStart(2, '0');
}

function countLabel(count, singular, plural) {
  const n = Number(count) || 0;
  return n + ' ' + (n === 1 ? singular : (plural || singular + 's'));
}

function formatDurationDisplay(track) {
  if (!track) return '--:--';
  if (track.duration && isFinite(track.duration) && track.duration > 0) {
    return formatTime(track.duration);
  }
  return track.type === 'youtube' ? '--:--' : '0:00';
}

function uid(prefix) {
  return (prefix || 'id') + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return n + ' B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return (v >= 100 ? Math.round(v) : v.toFixed(v >= 10 ? 1 : 2)) + ' ' + units[i];
}

function toast(message, type, opts) {
  const container = $('toastContainer');
  if (!container) return null;
  opts = opts || {};
  const el = document.createElement('div');
  el.className = 'toast' + (type === 'error' ? ' error' : '');
  const text = document.createElement('span');
  text.textContent = message;
  el.appendChild(text);

  let timer = null;
  const dismiss = () => {
    clearTimeout(timer);
    if (!el.isConnected) return;
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s';
    setTimeout(() => el.remove(), 220);
  };

  if (opts.actionLabel && typeof opts.onAction === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = opts.actionLabel;
    btn.addEventListener('click', () => {
      try { opts.onAction(); } catch (e) { console.error('Toast action failed:', e); }
      dismiss();
    });
    el.appendChild(btn);
  }

  container.appendChild(el);
  while (container.children.length > 4) container.firstElementChild.remove();
  timer = setTimeout(dismiss, opts.duration || (opts.actionLabel ? 7000 : 2800));
  return { dismiss };
}

function isSafeYouTubeId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id);
}

function ytThumbUrl(videoId) {
  return 'https://i.ytimg.com/vi/' + encodeURIComponent(String(videoId || '')) + '/mqdefault.jpg';
}

// Only YouTube thumbnail hosts are ever used as artwork; imported backups cannot
// inject arbitrary URLs into <img> tags or CSS url() values.
function isSafeArtUrl(url) {
  if (typeof url !== 'string' || !url) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === 'i.ytimg.com';
  } catch (e) {
    return false;
  }
}

function safeArtUrl(url, fallback) {
  if (isSafeArtUrl(url)) return url;
  return isSafeArtUrl(fallback) ? fallback : '';
}

function getInitials(title) {
  const clean = (title || 'M').trim().replace(/[^a-zA-Z0-9 ]/g, '');
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase() || 'M';
}

function renderThumbHtml(track, sizeClass) {
  if (track && track.type === 'youtube' && track.videoId) {
    const url = safeArtUrl(track.thumbnail, ytThumbUrl(track.videoId));
    if (!url) {
      return '<div class="thumb-fallback">YT</div>';
    }
    return (
      '<img src="' + escapeHtml(url) + '" alt="" loading="lazy" decoding="async" data-thumb-fallback />' +
      '<div class="thumb-fallback" style="display:none">YT</div>'
    );
  }
  return '<div class="thumb-fallback">' + escapeHtml(getInitials(track ? track.title : 'M')) + '</div>';
}

/* ============================================================================
   2b. ART COLOR ENGINE — reads each artwork's palette and themes the UI
   ============================================================================ */
const PALETTE_CACHE_KEY = 'mono.artcolors.v1';
const PALETTE_CACHE_MAX = 600;

function getTrackArtUrl(track) {
  if (!track) return '';
  if (track.type === 'youtube' && track.videoId) {
    return safeArtUrl(track.thumbnail, ytThumbUrl(track.videoId));
  }
  return safeArtUrl(track.thumbnail, '');
}

function hashStr(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function clampNum(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

function hslToRgb(h, s, l) {
  h = (((h % 360) + 360) % 360) / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [
    Math.round(channel(h + 1 / 3) * 255),
    Math.round(channel(h) * 255),
    Math.round(channel(h - 1 / 3) * 255),
  ];
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  const d = max - min;
  if (d > 0.0001) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return { h, s, l };
}

/* Dark-UI tuned palette: a readable accent plus a deeper shade for gradients */
function paletteFromHsl(h, s, l) {
  s = clampNum(s, 0.5, 0.92);
  l = clampNum(l, 0.5, 0.64);
  return {
    rgb: hslToRgb(h, s, l),
    deep: hslToRgb((h + 18) % 360, clampNum(s * 0.85, 0.45, 0.85), 0.26),
  };
}

/* Deterministic fallback for local tracks without artwork */
function fallbackPalette(seed) {
  const hash = hashStr(seed || 'monochrome');
  const h = hash % 360;
  const s = 0.5 + ((hash >> 9) % 25) / 100;
  const l = 0.54 + ((hash >> 15) % 8) / 100;
  return paletteFromHsl(h, s, l);
}

function computePaletteFromImage(img) {
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;

  const buckets = new Map();
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
    if (a < 200) continue;
    const l = (Math.max(r, g, b) + Math.min(r, g, b)) / 510;
    if (l < 0.06 || l > 0.94) continue;
    total++;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    let bucket = buckets.get(key);
    if (!bucket) { bucket = { r: 0, g: 0, b: 0, n: 0 }; buckets.set(key, bucket); }
    bucket.r += r; bucket.g += g; bucket.b += b; bucket.n++;
  }
  if (total === 0) return null;

  const scored = [];
  for (const bk of buckets.values()) {
    const r = bk.r / bk.n, g = bk.g / bk.n, b = bk.b / bk.n;
    const hsl = rgbToHsl(r, g, b);
    const satW = 0.25 + hsl.s;
    const lightW = 0.55 + (1 - Math.abs(hsl.l - 0.55) * 1.4);
    scored.push({ r, g, b, n: bk.n, hsl, score: bk.n * satW * lightW });
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];

  // Grayscale / near-monochrome art: keep the tint neutral instead of inventing a hue
  if (top.hsl.s < 0.12) {
    return {
      rgb: hslToRgb(top.hsl.h, 0.16, 0.62),
      deep: hslToRgb((top.hsl.h + 20) % 360, 0.2, 0.3),
    };
  }

  const accent = paletteFromHsl(top.hsl.h, top.hsl.s, top.hsl.l);
  let second = null;
  for (let i = 1; i < scored.length; i++) {
    const c = scored[i];
    if (c.n < top.n * 0.12 || c.hsl.s < 0.15) continue;
    const dh = Math.abs(c.hsl.h - top.hsl.h);
    if (Math.min(dh, 360 - dh) > 28) { second = c; break; }
  }
  if (second) {
    const deepHue = top.hsl.h * 0.45 + second.hsl.h * 0.55;
    const deepSat = clampNum(Math.max(top.hsl.s, second.hsl.s) * 0.8, 0.45, 0.85);
    accent.deep = hslToRgb(deepHue, deepSat, 0.27);
  }
  return accent;
}

function extractPaletteFromUrl(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      try { resolve(computePaletteFromImage(img)); } catch (e) { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

const ArtColors = {
  cache: new Map(),
  waiters: new Map(),
  failed: new Set(),
  jobs: [],
  activeJobs: 0,
  maxJobs: 5,
  cacheLoaded: false,
  saveTimer: null,
  ambientLayer: 0,
  npTrackId: null,
  npToken: 0,

  _loadCache() {
    if (this.cacheLoaded) return;
    this.cacheLoaded = true;
    try {
      const raw = localStorage.getItem(PALETTE_CACHE_KEY);
      if (!raw) return;
      const obj = JSON.parse(raw);
      if (obj && typeof obj === 'object') {
        Object.keys(obj).forEach((k) => {
          const v = obj[k];
          if (Array.isArray(v) && v.length === 6 && v.every((n) => typeof n === 'number')) {
            this.cache.set(k, { rgb: v.slice(0, 3), deep: v.slice(3) });
          }
        });
      }
    } catch (e) {}
  },

  _cacheGet(url) {
    this._loadCache();
    return this.cache.get(url) || null;
  },

  _cacheSet(url, palette) {
    // Re-insert so Map iteration order stays least-recently-used first.
    if (this.cache.has(url)) this.cache.delete(url);
    this.cache.set(url, palette);
    while (this.cache.size > PALETTE_CACHE_MAX) {
      const oldest = this.cache.keys().next().value;
      this.cache.delete(oldest);
    }
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this._persistCache(), 400);
  },

  _persistCache() {
    try {
      const entries = Array.from(this.cache.entries()).slice(-PALETTE_CACHE_MAX);
      const obj = {};
      entries.forEach(([k, v]) => { obj[k] = v.rgb.concat(v.deep); });
      localStorage.setItem(PALETTE_CACHE_KEY, JSON.stringify(obj));
    } catch (e) {}
  },

  _enqueue(url, onPalette, onFail) {
    const cached = this._cacheGet(url);
    if (cached) { onPalette(cached); return; }
    if (this.failed.has(url)) { if (onFail) onFail(); return; }
    const waiting = this.waiters.get(url);
    if (waiting) { waiting.push({ onPalette, onFail }); return; }
    this.waiters.set(url, [{ onPalette, onFail }]);
    this.jobs.push(url);
    this._pump();
  },

  _pump() {
    while (this.activeJobs < this.maxJobs && this.jobs.length > 0) {
      const url = this.jobs.shift();
      this.activeJobs++;
      extractPaletteFromUrl(url).then((palette) => {
        this.activeJobs--;
        const waiting = this.waiters.get(url) || [];
        this.waiters.delete(url);
        if (palette) {
          this._cacheSet(url, palette);
          waiting.forEach((w) => { try { w.onPalette(palette); } catch (e) {} });
        } else {
          this.failed.add(url);
          waiting.forEach((w) => { if (w.onFail) { try { w.onFail(); } catch (e) {} } });
        }
        this._pump();
      });
    }
  },

  _apply(el, palette) {
    el.style.setProperty('--art-rgb', palette.rgb.join(', '));
    el.style.setProperty('--art-deep-rgb', palette.deep.join(', '));
  },

  /* Find every element carrying data-art-src / data-art-title and color it */
  hydrate(root) {
    if (!root) return;
    this._loadCache();
    root.querySelectorAll('[data-art-src], [data-art-title]').forEach((el) => {
      if (el.dataset.artResolved === '1') return;
      el.dataset.artResolved = '1';
      const src = el.getAttribute('data-art-src') || '';
      const title = el.getAttribute('data-art-title') || '';
      if (src) {
        const cached = this.cache.get(src);
        if (cached) { this._apply(el, cached); return; }
        this._enqueue(
          src,
          (palette) => this._apply(el, palette),
          () => this._apply(el, fallbackPalette(title || src))
        );
      } else {
        this._apply(el, fallbackPalette(title || 'monochrome'));
      }
    });
  },

  /* Ambient app tint + player accent follow the current track */
  applyNowPlaying(track) {
    if (!track) {
      if (this.npTrackId === null) return;
      this.npTrackId = null;
      this.npToken++;
      state.currentPalette = null;
      this._setAmbient(null);
      return;
    }
    if (track.id === this.npTrackId) return;
    this.npTrackId = track.id;
    const token = ++this.npToken;
    const src = getTrackArtUrl(track);
    const seed = track.title || track.id;
    const setPalette = (palette) => {
      if (token !== this.npToken) return;
      state.currentPalette = palette;
      this._setAmbient(palette);
    };
    if (src) {
      const cached = this._cacheGet(src);
      if (cached) { setPalette(cached); return; }
      this._enqueue(src, setPalette, () => setPalette(fallbackPalette(seed)));
    } else {
      setPalette(fallbackPalette(seed));
    }
  },

  _setAmbient(palette) {
    const root = document.documentElement;
    const layers = [$('ambientA'), $('ambientB')];
    if (!palette) {
      root.style.setProperty('--np-rgb', '255, 255, 255');
      root.style.setProperty('--np-deep-rgb', '140, 140, 150');
      layers.forEach((l) => { if (l) l.classList.remove('active'); });
      return;
    }
    const rgb = palette.rgb.join(', ');
    const deep = palette.deep.join(', ');
    root.style.setProperty('--np-rgb', rgb);
    root.style.setProperty('--np-deep-rgb', deep);

    const nextIdx = this.ambientLayer === 0 ? 1 : 0;
    const next = layers[nextIdx];
    const prev = layers[this.ambientLayer];
    if (next) {
      next.style.background =
        'radial-gradient(85% 75% at 12% 0%, rgba(' + rgb + ', 0.24) 0%, rgba(' + rgb + ', 0.07) 42%, rgba(' + rgb + ', 0) 72%), ' +
        'radial-gradient(70% 80% at 96% 100%, rgba(' + deep + ', 0.32) 0%, rgba(' + deep + ', 0.08) 40%, rgba(' + deep + ', 0) 72%)';
      next.classList.add('active');
    }
    if (prev) prev.classList.remove('active');
    this.ambientLayer = nextIdx;
  },
};

/* Build data attributes + inline vars that hook an element into the color engine */
function artAttrs(src, title, extraStyle) {
  const attrs = [];
  if (src) attrs.push('data-art-src="' + escapeHtml(src) + '"');
  if (title) attrs.push('data-art-title="' + escapeHtml(title) + '"');
  const styles = [];
  if (src) styles.push('--art-img:url(' + escapeHtml(src) + ')');
  if (extraStyle) styles.push(extraStyle);
  if (styles.length) attrs.push('style="' + styles.join(';') + '"');
  return attrs.join(' ');
}
