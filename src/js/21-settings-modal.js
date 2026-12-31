'use strict';

/* ---- Settings hub ---- */
function buildEqGridHtml() {
  let html = '';
  EQ_FREQS.forEach((freq, i) => {
    const val = clampNum(Number(state.eqBands[i]) || 0, -12, 12);
    const label = freq >= 1000 ? (freq / 1000) + 'k' : String(freq);
    html +=
      '<label class="eq-band">' +
        '<output data-eq-out="' + i + '">' + formatDb(val) + '</output>' +
        '<input type="range" min="-12" max="12" step="1" value="' + val + '" data-eq-band="' + i + '" ' +
          'aria-label="' + label + ' Hz band gain" />' +
        '<span>' + label + ' Hz</span>' +
      '</label>';
  });
  return '<div class="eq-grid">' + html + '</div>';
}

function buildSettingsBodyHtml() {
  const intensityBtns = [['calm', 'Calm'], ['balanced', 'Balanced'], ['intense', 'Intense']]
    .map(([v, l]) => '<button type="button" class="seg-btn" data-pulse-intensity="' + v + '">' + l + '</button>')
    .join('');
  const rateBtns = PLAYBACK_RATES
    .map((r) => '<button type="button" class="seg-btn" data-set-rate="' + r + '">' + r + '×</button>')
    .join('');
  const eqPresetBtns = Object.entries(EQ_PRESETS)
    .map(([key, p]) => '<button type="button" class="seg-btn" data-eq-preset="' + key + '">' + escapeHtml(p.label) + '</button>')
    .join('');
  const sleepBtns = [['15', '15 min'], ['30', '30 min'], ['45', '45 min'], ['60', '60 min'], ['end', 'End of track'], ['off', 'Off']]
    .map(([v, l]) => '<button type="button" class="seg-btn" data-sleep-preset="' + v + '">' + l + '</button>')
    .join('');
  const desktop = MonochromeNative.isDesktop();
  const desktopSwitchClass = 'switch' + (desktop ? '' : ' disabled');
  const desktopDisabled = desktop ? '' : ' disabled';

  return (
    '<div class="settings-section">' +
      '<div class="settings-section-title">Pulse</div>' +
      '<div class="settings-row">' +
        '<div><div class="settings-label">Audio-reactive pulse</div>' +
        '<div class="settings-hint">Glow, artwork bloom and border response to the music. Local files use real audio analysis; YouTube streams use a simulated tempo.</div></div>' +
        '<label class="switch" title="Toggle pulse">' +
          '<input type="checkbox" data-pulse-enabled aria-label="Audio-reactive pulse" ' + (state.pulseEnabled ? 'checked' : '') + ' />' +
          '<span class="switch-track" aria-hidden="true"></span>' +
        '</label>' +
      '</div>' +
      '<div class="settings-row">' +
        '<div><div class="settings-label">Pulse intensity</div>' +
        '<div class="settings-hint">How strongly the pulse blooms. With reduced motion enabled, only glow and opacity change — never scale.</div></div>' +
        '<div class="settings-control"><div class="segmented wrap" role="group" aria-label="Pulse intensity">' + intensityBtns + '</div></div>' +
      '</div>' +
      '<div class="settings-row">' +
        '<div><div class="settings-label">Default tempo for YouTube</div>' +
        '<div class="settings-hint">YouTube audio can\'t be analysed, so its pulse is simulated. Press <span class="kbd">T</span> along with a stream (or use the TAP button) to lock its tempo — remembered per track and playlist. This default covers streams you haven\'t tapped yet.</div></div>' +
        '<div class="settings-control">' +
          '<button type="button" class="icon-btn" data-set-action="bpm-down" aria-label="Decrease default BPM">−</button>' +
          '<span class="settings-value" data-set-bpm-value style="min-width:62px;">' + state.pulseDefaultBpm + ' BPM</span>' +
          '<button type="button" class="icon-btn" data-set-action="bpm-up" aria-label="Increase default BPM">+</button>' +
        '</div>' +
      '</div>' +
    '</div>' +

    '<div class="settings-section">' +
      '<div class="settings-section-title">Performance</div>' +
      '<div class="settings-row">' +
        '<div><div class="settings-label">Performance mode</div>' +
        '<div class="settings-hint">Pauses the visualizer and pulse glow even while this window is focused — useful while gaming or sharing your screen. Playback and sound are unchanged.</div></div>' +
        '<label class="switch" title="Toggle performance mode">' +
          '<input type="checkbox" data-performance-mode aria-label="Performance mode" ' + (state.performanceMode ? 'checked' : '') + ' />' +
          '<span class="switch-track" aria-hidden="true"></span>' +
        '</label>' +
      '</div>' +
    '</div>' +

    '<div class="settings-section">' +
      '<div class="settings-section-title">Desktop &amp; startup</div>' +
      '<div class="settings-row">' +
        '<div><div class="settings-label">Launch at Windows startup</div>' +
        '<div class="settings-hint">Starts Monochrome minimized to the system tray when you sign in to Windows.</div></div>' +
        '<label class="' + desktopSwitchClass + '" title="Launch at Windows startup">' +
          '<input type="checkbox" data-launch-at-startup aria-label="Launch at Windows startup"' + (state.launchAtStartup ? ' checked' : '') + desktopDisabled + ' />' +
          '<span class="switch-track" aria-hidden="true"></span>' +
        '</label>' +
      '</div>' +
      '<div class="settings-row">' +
        '<div><div class="settings-label">Minimize to tray when closed</div>' +
        '<div class="settings-hint">Closing the window keeps music playing from the system tray. Visual effects pause automatically while hidden; right-click the tray icon for playback controls or to quit.</div></div>' +
        '<label class="' + desktopSwitchClass + '" title="Minimize to tray when closed">' +
          '<input type="checkbox" data-close-to-tray aria-label="Minimize to tray when closed"' + (state.closeToTray ? ' checked' : '') + desktopDisabled + ' />' +
          '<span class="switch-track" aria-hidden="true"></span>' +
        '</label>' +
      '</div>' +
      (desktop ? '' : '<div class="settings-hint" style="max-width:none;">Available in the installed Monochrome desktop app.</div>') +
    '</div>' +

    '<div class="settings-section">' +
      '<div class="settings-section-title">Sleep timer</div>' +
      '<div class="settings-row">' +
        '<div><div class="settings-label">Stop playback after…</div>' +
        '<div class="settings-hint">Timed modes fade the volume out over the last 10 seconds, then pause.</div></div>' +
        '<div class="settings-control"><div class="segmented wrap" role="group" aria-label="Sleep timer presets">' + sleepBtns + '</div></div>' +
      '</div>' +
      '<div class="settings-hint" data-sleep-status style="max-width:none;"></div>' +
    '</div>' +

    '<div class="settings-section">' +
      '<div class="settings-section-title">Playback — local files</div>' +
      '<div class="settings-row">' +
        '<div><div class="settings-label">Playback speed</div>' +
        '<div class="settings-hint">Applies to local files only; YouTube streams always play at 1×.</div></div>' +
        '<div class="settings-control"><div class="segmented wrap" role="group" aria-label="Playback speed">' + rateBtns + '</div></div>' +
      '</div>' +
      '<div class="settings-row" style="display:block;">' +
        '<div class="settings-label" style="margin-bottom:8px;">Equalizer</div>' +
        '<div class="settings-control" style="margin-bottom:10px;"><div class="segmented wrap" role="group" aria-label="Equalizer presets">' + eqPresetBtns + '</div></div>' +
        buildEqGridHtml() +
        '<div class="settings-hint" style="max-width:none;margin-top:8px;">5-band EQ applied to local playback only. The pulse and visualiser keep listening to the unmodified audio.</div>' +
      '</div>' +
    '</div>' +

    '<div class="settings-section">' +
      '<div class="settings-section-title">Storage</div>' +
      '<div class="settings-row">' +
        '<div><div class="settings-label">Persistent storage</div>' +
        '<div class="settings-hint">Ask the browser to protect your library from automatic eviction under storage pressure.</div></div>' +
        '<div class="settings-control"><button type="button" class="btn-ghost btn-sm" data-set-action="persist">Protect library</button></div>' +
      '</div>' +
      '<div class="storage-meter" aria-hidden="true"><i data-storage-bar></i></div>' +
      '<div class="storage-info" data-storage-info role="status" aria-live="polite">Checking storage…</div>' +
    '</div>' +

    '<div class="settings-section">' +
      '<div class="settings-section-title">Backup &amp; export</div>' +
      '<div class="settings-hint" style="margin:0 0 10px;max-width:none;">Backup saves track metadata, playlists, YouTube streams and settings as JSON. Restoring merges into your current library — local audio files stay in this browser, so export them separately if you\'re moving devices.</div>' +
      '<div class="settings-actions">' +
        '<button type="button" class="btn-ghost btn-sm" data-set-action="export-json">Export backup (.json)</button>' +
        '<button type="button" class="btn-ghost btn-sm" data-set-action="export-audio">Export local audio files</button>' +
        '<button type="button" class="btn-ghost btn-sm" data-set-action="restore">Restore from backup…</button>' +
        '<input type="file" accept=".json,application/json" data-restore-input hidden />' +
      '</div>' +
    '</div>' +

    '<div class="settings-section">' +
      '<div class="settings-section-title">More</div>' +
      '<div class="settings-row">' +
        '<div><div class="settings-label">Keyboard shortcuts</div><div class="settings-hint">Playback, seeking, tempo tapping and navigation keys.</div></div>' +
        '<div class="settings-control"><button type="button" class="btn-ghost btn-sm" data-set-action="shortcuts">View shortcuts</button></div>' +
      '</div>' +
      '<div class="settings-row">' +
        '<div><div class="settings-label">Erase all data</div><div class="settings-hint">Deletes local files, YouTube streams, playlists and settings stored in this browser. This cannot be undone.</div></div>' +
        '<div class="settings-control"><button type="button" class="btn-ghost btn-sm danger" data-set-action="reset">Erase all data</button></div>' +
      '</div>' +
    '</div>'
  );
}

function syncSettingsControls(scope) {
  const root = scope || document;
  const pulseCb = root.querySelector('[data-pulse-enabled]');
  if (pulseCb) pulseCb.checked = !!state.pulseEnabled;
  const perfCb = root.querySelector('[data-performance-mode]');
  if (perfCb) perfCb.checked = !!state.performanceMode;
  const launchCb = root.querySelector('[data-launch-at-startup]');
  if (launchCb) launchCb.checked = !!state.launchAtStartup;
  const trayCb = root.querySelector('[data-close-to-tray]');
  if (trayCb) trayCb.checked = !!state.closeToTray;
  root.querySelectorAll('[data-pulse-intensity]').forEach((b) => {
    const on = b.dataset.pulseIntensity === state.pulseIntensity;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const bpmEl = root.querySelector('[data-set-bpm-value]');
  if (bpmEl) bpmEl.textContent = state.pulseDefaultBpm + ' BPM';
  root.querySelectorAll('[data-set-rate]').forEach((b) => {
    const on = Number(b.dataset.setRate) === Number(state.playbackRate);
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const eqKey = getMatchingEqPreset();
  root.querySelectorAll('[data-eq-preset]').forEach((b) => {
    const on = b.dataset.eqPreset === eqKey;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  root.querySelectorAll('[data-eq-band]').forEach((input) => {
    const i = Number(input.dataset.eqBand);
    const v = clampNum(Number(state.eqBands[i]) || 0, -12, 12);
    input.value = String(v);
    const out = root.querySelector('[data-eq-out="' + i + '"]');
    if (out) out.textContent = formatDb(v);
  });
  if (typeof renderStorageInfoUI === 'function') renderStorageInfoUI();
}

async function refreshLaunchAtStartupState(body) {
  if (!MonochromeNative.isDesktop()) return;
  try {
    state.launchAtStartup = !!(await MonochromeNative.getAutostartEnabled());
    if (body) syncSettingsControls(body);
  } catch (e) {
    console.error('Could not read startup setting:', e);
  }
}

async function applyLaunchAtStartupSetting(enabled, body) {
  const previous = !!state.launchAtStartup;
  const wanted = !!enabled;
  if (!MonochromeNative.isDesktop()) {
    state.launchAtStartup = previous;
    if (body) syncSettingsControls(body);
    return state.launchAtStartup;
  }
  try {
    const actual = await MonochromeNative.setAutostartEnabled(wanted);
    state.launchAtStartup = !!actual;
    toast(state.launchAtStartup
      ? 'Monochrome will launch at Windows startup'
      : 'Monochrome removed from Windows startup');
  } catch (e) {
    console.error('Startup setting failed:', e);
    toast('Could not change startup setting', 'error');
    try {
      state.launchAtStartup = !!(await MonochromeNative.getAutostartEnabled());
    } catch (err) {
      state.launchAtStartup = previous;
    }
  }
  if (body) syncSettingsControls(body);
  return state.launchAtStartup;
}

async function handleLaunchAtStartupToggle(checkbox, body) {
  checkbox.disabled = true;
  try {
    await applyLaunchAtStartupSetting(checkbox.checked, body);
  } finally {
    checkbox.disabled = !MonochromeNative.isDesktop();
  }
}

async function applyCloseToTraySetting(enabled, body) {
  const previous = !!state.closeToTray;
  state.closeToTray = !!enabled;
  if (MonochromeNative.isDesktop()) {
    try {
      await MonochromeNative.setCloseToTray(state.closeToTray);
    } catch (e) {
      console.error('Close-to-tray setting failed:', e);
      state.closeToTray = previous;
      toast('Could not change close-to-tray behavior', 'error');
      if (body) syncSettingsControls(body);
      return state.closeToTray;
    }
  }
  saveSetting('closeToTray', state.closeToTray);
  if (body) syncSettingsControls(body);
  return state.closeToTray;
}

function bindSettingsModal(m) {
  const body = m.body;
  syncSettingsControls(body);
  updateSleepTimerUI();

  body.addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches('[data-pulse-enabled]')) {
      PulseEngine.setEnabled(t.checked);
      syncPulseButtonsUI();
    } else if (t.matches('[data-performance-mode]')) {
      setPerformanceMode(t.checked);
      syncPulseButtonsUI();
      syncSettingsControls(body);
    } else if (t.matches('[data-launch-at-startup]')) {
      handleLaunchAtStartupToggle(t, body);
    } else if (t.matches('[data-close-to-tray]')) {
      applyCloseToTraySetting(t.checked, body);
    } else if (t.matches('[data-eq-band]')) {
      state.eqPreset = getMatchingEqPreset();
      saveSetting('eqBands', state.eqBands.slice());
      saveSetting('eqPreset', state.eqPreset);
      syncSettingsControls(body);
    }
  });

  body.addEventListener('input', (e) => {
    const t = e.target;
    if (t.matches('[data-eq-band]')) {
      const i = Number(t.dataset.eqBand);
      const v = clampNum(Math.round(Number(t.value) || 0), -12, 12);
      state.eqBands[i] = v;
      LocalEngine.applyEq();
      const out = body.querySelector('[data-eq-out="' + i + '"]');
      if (out) out.textContent = formatDb(v);
      // Keep the preset highlight live while dragging.
      const eqKey = getMatchingEqPreset();
      body.querySelectorAll('[data-eq-preset]').forEach((b) => {
        const on = b.dataset.eqPreset === eqKey;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
  });

  body.addEventListener('click', (e) => {
    const intensityBtn = e.target.closest('[data-pulse-intensity]');
    if (intensityBtn) {
      PulseEngine.setIntensity(intensityBtn.dataset.pulseIntensity);
      syncSettingsControls(body);
      return;
    }
    const rateBtn = e.target.closest('[data-set-rate]');
    if (rateBtn) {
      setPlaybackRate(Number(rateBtn.dataset.setRate));
      syncSettingsControls(body);
      return;
    }
    const eqBtn = e.target.closest('[data-eq-preset]');
    if (eqBtn) {
      setEqPreset(eqBtn.dataset.eqPreset);
      syncSettingsControls(body);
      return;
    }
    const sleepBtn = e.target.closest('[data-sleep-preset]');
    if (sleepBtn) {
      const mode = sleepBtn.dataset.sleepPreset;
      if (mode === 'off') startSleepTimer('off');
      else if (mode === 'end') startSleepTimer('end');
      else startSleepTimer('minutes', Number(mode));
      updateSleepTimerUI();
      return;
    }
    const actBtn = e.target.closest('[data-set-action]');
    if (actBtn) {
      const act = actBtn.dataset.setAction;
      if (act === 'bpm-down') setDefaultPulseBpm(state.pulseDefaultBpm - 5);
      else if (act === 'bpm-up') setDefaultPulseBpm(state.pulseDefaultBpm + 5);
      else if (act === 'persist') requestPersistentStorage();
      else if (act === 'export-json') exportLibraryBackup();
      else if (act === 'export-audio') exportLocalAudioFiles();
      else if (act === 'restore') {
        const inp = body.querySelector('[data-restore-input]');
        if (inp) { inp.value = ''; inp.click(); }
      } else if (act === 'shortcuts') {
        showShortcutsModal();
      } else if (act === 'reset') {
        showConfirmModal({
          title: 'Erase all data?',
          message: 'This permanently deletes all local files, YouTube streams, playlists and settings stored in this browser.',
          detail: 'This cannot be undone. Export a backup first if you want to keep your library metadata.',
          confirmLabel: 'Erase everything',
          onConfirm: () => resetAllData(),
        });
      }
    }
  });

  const restoreInput = body.querySelector('[data-restore-input]');
  if (restoreInput) {
    restoreInput.addEventListener('change', () => {
      const file = restoreInput.files && restoreInput.files[0];
      restoreInput.value = '';
      if (file) restoreFromBackupFile(file);
    });
  }
}

function showSettingsModal() {
  openModal({
    title: 'Settings & more',
    size: 'lg',
    bodyHtml: buildSettingsBodyHtml(),
    actionsHtml: '<button type="button" class="btn-primary" data-modal-close>Done</button>',
    onMount: (m) => {
      bindSettingsModal(m);
      refreshLaunchAtStartupState(m.body);
    },
  });
  refreshStorageInfo();
}
