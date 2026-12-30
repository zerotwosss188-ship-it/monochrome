'use strict';

/* ---- Playback speed, EQ & default pulse tempo helpers ---- */
function formatDb(v) {
  const n = Math.round(Number(v) || 0);
  return (n > 0 ? '+' : '') + n + ' dB';
}

function getMatchingEqPreset() {
  const bands = Array.isArray(state.eqBands) ? state.eqBands : [0, 0, 0, 0, 0];
  for (const [key, p] of Object.entries(EQ_PRESETS)) {
    if (p.bands.every((v, i) => Number(bands[i]) === v)) return key;
  }
  return 'custom';
}

function setPlaybackRate(rate, opts) {
  opts = opts || {};
  const r = PLAYBACK_RATES.includes(Number(rate)) ? Number(rate) : 1;
  state.playbackRate = r;
  if (opts.persist !== false) saveSetting('playbackRate', r);
  LocalEngine.setPlaybackRate(r);
  updatePlayerUI();
}

function cyclePlaybackRate() {
  const track = getCurrentTrack();
  if (!track || track.type !== 'local') {
    toast('Playback speed applies to local files');
    return;
  }
  const idx = Math.max(0, PLAYBACK_RATES.indexOf(Number(state.playbackRate) || 1));
  const next = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length];
  setPlaybackRate(next);
  toast('Playback speed: ' + next + '×');
}

function setEqPreset(key) {
  const p = EQ_PRESETS[key];
  if (!p) return;
  state.eqPreset = key;
  state.eqBands = p.bands.slice();
  saveSetting('eqBands', state.eqBands);
  saveSetting('eqPreset', key);
  LocalEngine.applyEq();
}

function setDefaultPulseBpm(value) {
  const v = clampNum(Math.round(Number(value) || 100), 60, 180);
  state.pulseDefaultBpm = v;
  saveSetting('pulseBpm', v);
  const track = getCurrentTrack();
  const isYt = !!(track && track.type === 'youtube');
  if (!isYt) {
    PulseEngine.setBpm(v, { persistDefault: false });
  } else if (!hasRememberedBpm(track)) {
    PulseEngine.setBpm(v, { persistDefault: false });
    updateNowPlayingBpmDisplays(v);
  }
  const root = modalStack.length ? modalStack[modalStack.length - 1].modal : document;
  const bpmEl = root.querySelector('[data-set-bpm-value]');
  if (bpmEl) bpmEl.textContent = state.pulseDefaultBpm + ' BPM';
}

/* ---- Storage helpers ---- */
async function refreshStorageInfo() {
  const info = { supported: false, persistent: false, usage: 0, quota: 0 };
  try {
    if (navigator.storage && typeof navigator.storage.estimate === 'function') {
      const est = await navigator.storage.estimate();
      info.supported = true;
      info.usage = Number(est.usage) || 0;
      info.quota = Number(est.quota) || 0;
    }
    if (navigator.storage && typeof navigator.storage.persisted === 'function') {
      info.persistent = await navigator.storage.persisted();
    }
  } catch (e) {}
  state.storageInfo = info;
  renderStorageInfoUI();
  return info;
}

function renderStorageInfoUI() {
  const info = state.storageInfo;
  if (!info) return;
  const pct = info.quota > 0 ? Math.min(100, (info.usage / info.quota) * 100) : 0;
  const bar = document.querySelector('[data-storage-bar]');
  if (bar) bar.style.width = (pct > 0 && pct < 2 ? 2 : pct).toFixed(1) + '%';
  const textEl = document.querySelector('[data-storage-info]');
  if (textEl) {
    let text;
    if (!info.supported) {
      text = 'This browser doesn\'t expose a storage estimate. Your library is stored in IndexedDB on this device.';
    } else {
      text = 'Using ' + formatBytes(info.usage) + ' of ' + formatBytes(info.quota) + ' available (' +
        (pct < 1 ? pct.toFixed(2) : pct.toFixed(1)) + '% of quota).';
    }
    text += info.persistent
      ? ' Persistent storage is on — the browser won\'t evict your library automatically.'
      : ' Storage is best-effort — the browser may clear it under storage pressure.';
    textEl.textContent = text;
  }
  const btn = document.querySelector('[data-set-action="persist"]');
  if (btn) {
    const canPersist = !!(navigator.storage && typeof navigator.storage.persist === 'function');
    btn.disabled = !!info.persistent || !canPersist;
    btn.textContent = info.persistent ? 'Protected' : (canPersist ? 'Protect library' : 'Not supported');
  }
}

async function requestPersistentStorage() {
  if (!(navigator.storage && typeof navigator.storage.persist === 'function')) {
    toast('Persistent storage is not supported in this browser', 'error');
    return;
  }
  try {
    const granted = await navigator.storage.persist();
    await refreshStorageInfo();
    toast(granted ? 'Persistent storage granted' : 'Browser declined persistent storage', granted ? undefined : 'error');
  } catch (e) {
    toast('Could not request persistent storage', 'error');
  }
}
