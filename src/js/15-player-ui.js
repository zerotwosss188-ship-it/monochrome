'use strict';

/* ============================================================================
   13. PLAYER UI & QUEUE DRAWER
   ============================================================================ */
function updatePlayerUI() {
  const track = getCurrentTrack();
  ArtColors.applyNowPlaying(track);

  $('npTitle').textContent = track ? (track.title || 'Untitled') : 'No track playing';
  $('npArtist').textContent = track ? (track.artist || '') : 'Select a track to begin';
  if (typeof updateFocusViewTrack === 'function') updateFocusViewTrack(track);

  // Now playing artwork
  const artImg = $('npArtImg');
  const artFallback = $('npArtFallback');
  const videoBadge = $('npVideoBadge');

  if (track && track.type === 'youtube' && track.videoId) {
    artImg.src = safeArtUrl(track.thumbnail, ytThumbUrl(track.videoId));
    artImg.style.display = 'block';
    artFallback.style.display = 'none';
    videoBadge.style.display = 'flex';
  } else if (track) {
    artImg.style.display = 'none';
    artFallback.style.display = 'flex';
    artFallback.textContent = getInitials(track.title);
    videoBadge.style.display = 'none';
  } else {
    artImg.style.display = 'none';
    artFallback.style.display = 'flex';
    artFallback.innerHTML = '<svg class="ico"><use href="#i-music"/></svg>';
    videoBadge.style.display = 'none';
  }

  // Play / Pause button
  $('playBtn').innerHTML = state.isPlaying
    ? '<svg class="ico"><use href="#i-pause"/></svg>'
    : '<svg class="ico"><use href="#i-play"/></svg>';

  // Shuffle / Repeat states
  $('shuffleBtn').classList.toggle('active', state.shuffle);

  const repeatBtn = $('repeatBtn');
  repeatBtn.classList.toggle('active', state.repeat !== 'off');
  repeatBtn.innerHTML = state.repeat === 'one'
    ? '<svg class="ico ico-sm"><use href="#i-repeat-one"/></svg>'
    : '<svg class="ico ico-sm"><use href="#i-repeat"/></svg>';

  // Volume / Mute
  const muteBtn = $('muteBtn');
  muteBtn.innerHTML = (state.muted || state.volume === 0)
    ? '<svg class="ico ico-sm"><use href="#i-mute"/></svg>'
    : '<svg class="ico ico-sm"><use href="#i-volume"/></svg>';

  const volBar = $('volumeBar');
  volBar.value = Math.round(state.volume * 100);
  volBar.style.setProperty('--pct', volBar.value + '%');

  // Video toggle
  const videoBtn = $('videoToggleBtn');
  const canVideo = !!(track && track.type === 'youtube');
  videoBtn.disabled = !canVideo;
  videoBtn.classList.toggle('active', state.videoPreviewVisible && canVideo && YouTubeEngine.ready);

  // Playback speed pill (local files only)
  const speedBtn = $('speedBtn');
  if (speedBtn) {
    const rate = Number(state.playbackRate) || 1;
    speedBtn.textContent = (rate === 1 ? '1' : String(rate)) + '×';
    speedBtn.disabled = !(track && track.type === 'local');
    speedBtn.title = (track && track.type === 'local')
      ? 'Playback speed for local files (click to cycle)'
      : 'Playback speed applies to local files';
  }

  // Mobile mini strip (shown ≤840px)
  const mThumb = $('mobileNowThumb');
  const mTitle = $('mobileNowTitle');
  const mArtist = $('mobileNowArtist');
  if (mTitle) mTitle.textContent = track ? (track.title || 'Untitled') : 'No track playing';
  if (mArtist) mArtist.textContent = track ? (track.artist || (track.type === 'youtube' ? 'YouTube' : 'Local File')) : 'Tap for Now Playing';
  if (mThumb) {
    mThumb.innerHTML = track
      ? renderThumbHtml(track)
      : '<svg class="ico ico-sm"><use href="#i-music"/></svg>';
  }

  syncPlaybackActive();
  updateMediaSessionPlaybackState();
  updateTrackRowStates();
  updateProgressUI();
  renderNowPlayingPanel();
  PulseEngine.onPlaybackChange();
  syncTempoReadoutLoop();
}

let npProgressEls = [];

function syncPulseButtonsUI() {
  const active = !!state.pulseEnabled && !state.performanceMode;
  document.querySelectorAll('[data-np-action="pulse"]').forEach((btn) => {
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function updateNowPlayingPanelProgress(time, dur) {
  npProgressEls = npProgressEls.filter((entry) => entry.fill && entry.fill.isConnected);
  if (npProgressEls.length === 0) return;
  const hasEngine = !!state.activeEngine;
  const t = typeof time === 'number' ? time
    : (state.activeEngine === 'local' ? LocalEngine.getTime()
      : (state.activeEngine === 'youtube' ? YouTubeEngine.getTime() : 0));
  const d = typeof dur === 'number' ? dur
    : (state.activeEngine === 'local' ? LocalEngine.getDuration()
      : (state.activeEngine === 'youtube' ? YouTubeEngine.getDuration() : 0));
  const pct = hasEngine && d > 0 ? Math.max(0, Math.min(100, (t / d) * 100)) : 0;
  npProgressEls.forEach((entry) => {
    entry.cur.textContent = hasEngine ? formatTime(t) : '0:00';
    entry.durEl.textContent = hasEngine && d > 0 ? formatTime(d) : '0:00';
    entry.fill.style.width = pct.toFixed(2) + '%';
  });
}

function renderNowPlayingRowHtml(t, idx, isCurrent) {
  const art = getTrackArtUrl(t);
  const playing = isCurrent && state.isPlaying;
  return (
    '<button class="np-q-row has-art-fill' + (isCurrent ? ' current' : '') + (playing ? ' playing' : '') + '" ' +
      'data-np-q-idx="' + idx + '" ' + artAttrs(art, t.title || 'Untitled') + ' ' +
      'aria-label="Play ' + escapeHtml(t.title || 'track') + '">' +
      '<span class="np-q-thumb">' +
        renderThumbHtml(t) +
        (isCurrent ? '<span class="row-eq" aria-hidden="true"><i></i><i></i><i></i></span>' : '') +
      '</span>' +
      '<span class="np-q-info">' +
        '<span class="np-q-title" style="display:block">' + escapeHtml(t.title || 'Untitled') + '</span>' +
        '<span class="np-q-artist" style="display:block">' + escapeHtml(t.artist || '') + '</span>' +
      '</span>' +
      '<span class="np-q-dur">' + formatDurationDisplay(t) + '</span>' +
    '</button>'
  );
}

function buildNowPlayingPanelHtml() {
  const track = getCurrentTrack();
  const isYt = !!(track && track.type === 'youtube');
  const isLocal = !!(track && track.type === 'local');
  const pulseActive = !!state.pulseEnabled && !state.performanceMode;

  let html =
    '<div class="np-panel-header">' +
      '<span class="np-panel-label">NOW PLAYING</span>' +
      '<span class="np-breath" aria-hidden="true"><i></i><i></i><i></i><i></i></span>' +
      '<button class="np-pulse-btn' + (pulseActive ? ' active' : '') + '" data-np-action="pulse" ' +
        'aria-pressed="' + (pulseActive ? 'true' : 'false') + '" title="Breathing pulse on/off">' +
        '<svg class="ico"><use href="#i-pulse"/></svg>' +
        '<span>Pulse</span>' +
      '</button>' +
    '</div>';

  if (isYt) {
    const remembered = hasRememberedBpm(track);
    html +=
      '<div class="np-bpm-row" title="Simulated tempo pulse (YouTube audio is cross-origin and cannot be analysed)">' +
        '<span class="np-bpm-label">Simulated tempo</span>' +
        '<div class="np-bpm-stepper">' +
          '<button class="np-bpm-step" data-np-action="bpm-down" aria-label="Decrease simulated BPM">−</button>' +
          '<span class="np-bpm-val" data-np-bpm-val>' + state.pulseBpm + ' BPM</span>' +
          '<button class="np-bpm-step" data-np-action="bpm-up" aria-label="Increase simulated BPM">+</button>' +
          '<button class="np-tap-btn" data-np-action="tap" title="Tap along to the beat (T) to lock the tempo" aria-label="Tap tempo">TAP</button>' +
        '</div>' +
        '<span class="np-tempo-note" data-np-bpm-note style="flex-basis:100%;">' +
          (remembered
            ? 'Remembered for this ' + (track.youtubeSourceId ? 'playlist' : 'track') + ' — tap T to re-lock.'
            : 'Simulated — press T along with the beat to match it.') +
        '</span>' +
      '</div>';
  } else if (isLocal) {
    const est = PulseEngine.getEstimatedBpm();
    html +=
      '<div class="np-tempo-row" title="Estimated live from bass/kick onsets in the local audio">' +
        '<span class="np-bpm-label">Detected tempo</span>' +
        '<span class="np-tempo-val" data-np-tempo>' + (est ? '~' + est + ' BPM' : 'Listening…') + '</span>' +
      '</div>';
  }

  if (track) {
    const playIcon = state.isPlaying ? 'i-pause' : 'i-play';
    const badgeLabel = isYt ? 'YouTube' : 'Local File';
    html +=
      '<div class="np-card">' +
        '<div class="np-card-art">' + renderThumbHtml(track) + '</div>' +
        '<div class="np-card-meta">' +
          '<div class="np-card-title">' + escapeHtml(track.title || 'Untitled') + '</div>' +
          '<div class="np-card-artist-row">' +
            '<div class="np-card-artist">' + escapeHtml(track.artist || '') + '</div>' +
            '<span class="badge' + (isYt ? ' yt' : '') + '">' + badgeLabel + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="np-card-progress">' +
          '<div class="np-card-progress-track"><div class="np-card-progress-fill" data-np-fill></div></div>' +
          '<div class="np-card-times"><span data-np-cur>0:00</span><span data-np-dur>0:00</span></div>' +
        '</div>' +
        '<div class="np-panel-controls">' +
          '<button class="ctrl-btn" data-np-action="prev" title="Previous" aria-label="Previous track"><svg class="ico"><use href="#i-prev"/></svg></button>' +
          '<button class="np-panel-play" data-np-action="play" title="Play/Pause" aria-label="' + (state.isPlaying ? 'Pause' : 'Play') + '">' +
            '<svg class="ico"><use href="#' + playIcon + '"/></svg>' +
          '</button>' +
          '<button class="ctrl-btn" data-np-action="next" title="Next" aria-label="Next track"><svg class="ico"><use href="#i-next"/></svg></button>' +
        '</div>' +
      '</div>';
  } else {
    html +=
      '<div class="np-idle">' +
        '<div class="np-idle-ico"><svg class="ico"><use href="#i-music"/></svg></div>' +
        '<div class="np-idle-title">Nothing playing yet</div>' +
        '<div class="np-idle-sub">Pick a track from your library to start.</div>' +
      '</div>';
  }

  // PREVIOUS section (only meaningful while a track is active)
  if (track && state.queueIndex > 0) {
    const prevIdx = state.queueIndex - 1;
    const prevTrack = state.tracks.get(state.queue[prevIdx]);
    if (prevTrack) {
      html +=
        '<div class="np-section">' +
          '<div class="np-section-head"><span class="np-section-title">PREVIOUS</span></div>' +
          '<div class="np-q-list">' +
            renderNowPlayingRowHtml(prevTrack, prevIdx, prevTrack.id === state.currentTrackId) +
          '</div>' +
        '</div>';
    }
  }

  // UP NEXT section
  if (state.queue.length > 0) {
    if (state.shuffle) {
      const nextIdx = getNextIndex();
      const nextTrack = nextIdx !== null ? state.tracks.get(state.queue[nextIdx]) : null;
      if (nextTrack) {
        html +=
          '<div class="np-section">' +
            '<div class="np-section-head">' +
              '<span class="np-section-title">UP NEXT</span>' +
              '<span class="np-section-note">Shuffle is on</span>' +
            '</div>' +
            '<div class="np-q-list">' +
              renderNowPlayingRowHtml(nextTrack, nextIdx, nextTrack.id === state.currentTrackId) +
            '</div>' +
          '</div>';
      }
    } else {
      const startIdx = state.queueIndex >= 0 ? state.queueIndex + 1 : 0;
      const upNextItems = [];
      for (let i = startIdx; i < state.queue.length && upNextItems.length < 6; i++) {
        const t = state.tracks.get(state.queue[i]);
        if (t) upNextItems.push({ track: t, idx: i });
      }
      if (upNextItems.length > 0) {
        html +=
          '<div class="np-section">' +
            '<div class="np-section-head"><span class="np-section-title">UP NEXT</span></div>' +
            '<div class="np-q-list">';
        upNextItems.forEach((item) => {
          html += renderNowPlayingRowHtml(item.track, item.idx, item.track.id === state.currentTrackId);
        });
        html += '</div></div>';
      }
    }
  }

  return html;
}

function bindNowPlayingRoot(root) {
  root.querySelectorAll('[data-np-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.npAction;
      if (action === 'pulse') {
        PulseEngine.setEnabled(!state.pulseEnabled);
        syncPulseButtonsUI();
      } else if (action === 'bpm-down') {
        setActiveYtBpm(state.pulseBpm - 5);
      } else if (action === 'bpm-up') {
        setActiveYtBpm(state.pulseBpm + 5);
      } else if (action === 'tap') {
        handleTapTempo();
      } else if (action === 'prev') {
        $('prevBtn').click();
      } else if (action === 'play') {
        $('playBtn').click();
      } else if (action === 'next') {
        $('nextBtn').click();
      }
    });
  });

  root.querySelectorAll('[data-np-q-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.npQIdx, 10);
      if (isNaN(idx)) return;
      const id = state.queue[idx];
      if (!id) return;
      state.queueIndex = idx;
      playTrack(id, { fromQueue: true });
    });
  });

  ArtColors.hydrate(root);
}

let lastNowPlayingHtml = null;

function renderNowPlayingPanel() {
  const roots = [$('npPanel'), $('npSheetBody')].filter(Boolean);
  const html = buildNowPlayingPanelHtml();
  // updatePlayerUI() and renderQueue() often run back-to-back for the same
  // state (e.g. background auto-advance); skip the identical innerHTML swap.
  if (html === lastNowPlayingHtml) {
    updateNowPlayingPanelProgress();
    updateSleepTimerUI();
    return;
  }
  lastNowPlayingHtml = html;
  npProgressEls = [];
  roots.forEach((root) => {
    root.innerHTML = html;
    const fill = root.querySelector('[data-np-fill]');
    if (fill) {
      npProgressEls.push({
        fill,
        cur: root.querySelector('[data-np-cur]'),
        durEl: root.querySelector('[data-np-dur]'),
      });
    }
    bindNowPlayingRoot(root);
  });
  updateNowPlayingPanelProgress();
  updateSleepTimerUI();
}

function updateTrackRowStates() {
  document.querySelectorAll('.track-row').forEach((row) => {
    const id = row.dataset.trackId;
    if (!id) return;
    const isCurrent = state.currentTrackId === id;
    row.classList.toggle('current', isCurrent);
    row.classList.toggle('playing', isCurrent && state.isPlaying);
    const playBtn = row.querySelector('[data-action="play"]');
    if (playBtn) {
      playBtn.innerHTML = '<svg class="ico ico-sm"><use href="#' +
        (isCurrent && state.isPlaying ? 'i-pause' : 'i-play') + '"/></svg>';
    }
  });
}

function renderQueue() {
  const body = $('queueBody');
  if (!body) return;
  const countEl = $('queueCount');
  const clearBtn = $('clearQueueBtn');
  const currentId = state.queueIndex >= 0 ? state.queue[state.queueIndex] : null;
  const removableCount = state.queue.length - (currentId ? 1 : 0);
  if (countEl) countEl.textContent = state.queue.length ? '(' + state.queue.length + ')' : '';
  if (clearBtn) clearBtn.disabled = removableCount <= 0;

  if (state.queue.length === 0) {
    body.innerHTML =
      '<div class="queue-empty">Queue is empty.<br>' +
      '<span class="queue-empty-sub" style="padding:0;display:inline-block;">Click any track to start, or use “Add to queue” on a track row.</span></div>';
    renderNowPlayingPanel();
    return;
  }

  let html = '';
  state.queue.forEach((id, idx) => {
    const t = state.tracks.get(id);
    if (!t) return;
    const isCurrent = idx === state.queueIndex;
    const canMoveUp = !isCurrent && idx > 0;
    const canMoveDown = !isCurrent && idx < state.queue.length - 1;
    const dragHandle = isCurrent
      ? '<span class="row-eq" style="position:static;inset:auto;display:flex;background:none;padding:0;gap:2px;"><i></i><i></i><i></i></span>'
      : '<svg class="ico"><use href="#i-queue"/></svg>';
    html +=
      '<div class="queue-item' + (isCurrent ? ' current' : '') + '" data-q-idx="' + idx + '" draggable="' + (isCurrent ? 'false' : 'true') + '">' +
        '<span class="queue-drag" aria-hidden="true">' + dragHandle + '</span>' +
        '<div class="queue-thumb">' + renderThumbHtml(t) + '</div>' +
        '<div class="queue-item-info">' +
          '<div class="queue-item-title">' + escapeHtml(t.title || 'Untitled') + '</div>' +
          '<div class="queue-item-artist">' + escapeHtml(t.artist || '') + '</div>' +
        '</div>' +
        '<span class="queue-item-dur">' + formatDurationDisplay(t) + '</span>' +
        '<div class="queue-item-actions">' +
          '<button type="button" class="q-btn" data-q-act="up" title="Move up" aria-label="Move ' + escapeHtml(t.title || 'track') + ' up"' + (canMoveUp ? '' : ' disabled') + '><svg class="ico"><use href="#i-up"/></svg></button>' +
          '<button type="button" class="q-btn" data-q-act="down" title="Move down" aria-label="Move ' + escapeHtml(t.title || 'track') + ' down"' + (canMoveDown ? '' : ' disabled') + '><svg class="ico"><use href="#i-down"/></svg></button>' +
          '<button type="button" class="q-btn" data-q-act="remove" title="' + (isCurrent ? 'Currently playing' : 'Remove from queue') + '" aria-label="Remove ' + escapeHtml(t.title || 'track') + ' from queue"' + (isCurrent ? ' disabled' : '') + '><svg class="ico"><use href="#i-close"/></svg></button>' +
        '</div>' +
      '</div>';
  });

  body.innerHTML = html;
  let dragFromIdx = -1;

  body.querySelectorAll('.queue-item').forEach((el) => {
    const idx = parseInt(el.dataset.qIdx, 10);
    if (isNaN(idx)) return;

    el.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      if (idx === state.queueIndex) return;
      const id = state.queue[idx];
      if (!id) return;
      state.queueIndex = idx;
      playTrack(id, { fromQueue: true });
    });

    el.querySelectorAll('[data-q-act]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const act = btn.dataset.qAct;
        if (act === 'up') moveQueueItem(idx, idx - 1);
        else if (act === 'down') moveQueueItem(idx, idx + 1);
        else if (act === 'remove') removeQueueItem(idx);
      });
    });

    el.addEventListener('dragstart', (e) => {
      if (state.queueIndex === idx) { e.preventDefault(); return; }
      dragFromIdx = idx;
      el.classList.add('dragging');
      try {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(idx));
      } catch (err) {}
    });
    el.addEventListener('dragend', () => {
      dragFromIdx = -1;
      body.querySelectorAll('.queue-item').forEach((x) => x.classList.remove('dragging', 'drag-over'));
    });
    el.addEventListener('dragover', (e) => {
      if (dragFromIdx < 0) return;
      e.preventDefault();
      try { e.dataTransfer.dropEffect = 'move'; } catch (err) {}
      el.classList.add('drag-over');
    });
    el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      el.classList.remove('drag-over');
      if (dragFromIdx < 0 || dragFromIdx === idx) return;
      const from = dragFromIdx;
      dragFromIdx = -1;
      moveQueueItem(from, idx);
    });
  });
  renderNowPlayingPanel();
}

function setVideoPreviewVisible(visible) {
  const track = getCurrentTrack();
  if (!track || track.type !== 'youtube') {
    toast('Video preview is available for YouTube streams');
    return;
  }
  state.videoPreviewVisible = !!visible;
  // The iframe only exists while a YouTube track is actually playing.
  $('videoPreview').classList.toggle('hidden', !(state.videoPreviewVisible && YouTubeEngine.ready));
  updatePlayerUI();
}
