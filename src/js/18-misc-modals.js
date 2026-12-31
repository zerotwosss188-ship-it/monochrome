'use strict';

/* ---- Sleep timer dialog ---- */
function showSleepModal() {
  const presets = [['15', '15 min'], ['30', '30 min'], ['45', '45 min'], ['60', '60 min'], ['end', 'End of track'], ['off', 'Off']]
    .map(([v, l]) => '<button type="button" class="seg-btn" data-sleep-preset="' + v + '">' + l + '</button>')
    .join('');
  const bodyHtml =
    '<p style="margin:0 0 12px;">Playback pauses when the timer ends. Timed modes fade the volume over the last 10 seconds.</p>' +
    '<div class="segmented wrap" role="group" aria-label="Sleep timer presets" style="margin-bottom:12px;">' + presets + '</div>' +
    '<div class="settings-hint" data-sleep-status style="max-width:none;"></div>';
  openModal({
    title: 'Sleep timer',
    size: 'sm',
    bodyHtml,
    actionsHtml: '<button type="button" class="btn-ghost" data-modal-close>Close</button>',
    onMount: (m) => {
      updateSleepTimerUI();
      m.body.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-sleep-preset]');
        if (!btn) return;
        const mode = btn.dataset.sleepPreset;
        if (mode === 'off') startSleepTimer('off');
        else if (mode === 'end') startSleepTimer('end');
        else startSleepTimer('minutes', Number(mode));
        updateSleepTimerUI();
      });
    },
  });
}

/* ---- Keyboard shortcut sheet ---- */
const SHORTCUT_GROUPS = [
  { title: 'Playback', items: [
    { keys: ['Space'], label: 'Play / pause' },
    { keys: ['←', '→'], label: 'Seek back / forward 5 seconds' },
    { keys: ['Shift', '← / →'], label: 'Previous / next track' },
    { keys: ['↑', '↓'], label: 'Volume up / down' },
    { keys: ['M'], label: 'Mute / unmute' },
    { keys: ['S'], label: 'Shuffle on / off' },
    { keys: ['R'], label: 'Cycle repeat mode' },
    { keys: ['N'], label: 'Next track' },
    { keys: ['P'], label: 'Previous track' },
  ] },
  { title: 'Pulse & tempo', items: [
    { keys: ['T'], label: 'Tap tempo for the playing YouTube stream' },
  ] },
  { title: 'Navigation & display', items: [
    { keys: ['/'], label: 'Focus the search box' },
    { keys: ['?'], label: 'Open this shortcut sheet' },
    { keys: ['Esc'], label: 'Exit Focus Mode or close a dialog, the queue, or the Now Playing sheet' },
    { keys: ['V'], label: 'Toggle YouTube video preview' },
    { keys: [','], label: 'Open Settings & more' },
  ] },
];

function showShortcutsModal() {
  let html = '<div class="shortcuts-grid">';
  SHORTCUT_GROUPS.forEach((g) => {
    html += '<div class="shortcut-group-title">' + escapeHtml(g.title) + '</div>';
    g.items.forEach((it) => {
      html +=
        '<div class="shortcut-row"><span>' + escapeHtml(it.label) + '</span>' +
        '<span class="shortcut-keys">' + it.keys.map((k) => '<kbd class="kbd">' + escapeHtml(k) + '</kbd>').join('') + '</span></div>';
    });
  });
  html += '</div>';
  openModal({
    title: 'Keyboard shortcuts',
    size: 'sm',
    bodyHtml: html,
    actionsHtml: '<button type="button" class="btn-primary" data-modal-close>Got it</button>',
  });
}
