'use strict';

// Playback commands sent from the native tray menu (src-tauri/src/tray.rs).
function handleTrayAction(action) {
  if (action === 'play-pause') {
    if (state.isPlaying) pausePlayback();
    else resumePlayback();
  } else if (action === 'next') {
    const btn = $('nextBtn');
    if (btn) btn.click();
  } else if (action === 'previous') {
    const btn = $('prevBtn');
    if (btn) btn.click();
  }
}

/* ============================================================================
   15. FILE PICKER & DRAG-DROP
   ============================================================================ */
function triggerFilePicker() {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.accept = 'audio/*,.mp3,.wav,.ogg,.flac';
  input.style.display = 'none';
  document.body.appendChild(input);

  input.addEventListener('change', () => {
    if (input.files && input.files.length > 0) addLocalFiles(input.files);
    input.remove();
  });
  input.click();
}

let dragCounter = 0;
function setupDragAndDrop() {
  const overlay = $('dropOverlay');

  document.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragCounter++;
    overlay.classList.add('visible');
  });
  document.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragCounter--;
    if (dragCounter <= 0) {
      dragCounter = 0;
      overlay.classList.remove('visible');
    }
  });
  document.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  document.addEventListener('drop', (e) => {
    e.preventDefault();
    dragCounter = 0;
    overlay.classList.remove('visible');
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      addLocalFiles(e.dataTransfer.files);
    }
  });
}

/* ============================================================================
   16. EVENT BINDINGS
   ============================================================================ */
/* ---- Mobile Now Playing sheet & queue drawer helpers ---- */
let npSheetReturnFocus = null;

function isNowPlayingSheetOpen() {
  const overlay = $('npSheetOverlay');
  return !!(overlay && overlay.classList.contains('open'));
}

function openNowPlayingSheet() {
  const overlay = $('npSheetOverlay');
  if (!overlay || isNowPlayingSheetOpen()) return;
  npSheetReturnFocus = document.activeElement;
  renderNowPlayingPanel();
  overlay.classList.add('open');
  overlay.setAttribute('aria-hidden', 'false');
  const closeBtn = $('npSheetClose');
  if (closeBtn) { try { closeBtn.focus({ preventScroll: true }); } catch (e) {} }
}

function closeNowPlayingSheet(opts) {
  opts = opts || {};
  const overlay = $('npSheetOverlay');
  if (!overlay || !overlay.classList.contains('open')) return;
  overlay.classList.remove('open');
  overlay.setAttribute('aria-hidden', 'true');
  const rf = npSheetReturnFocus;
  npSheetReturnFocus = null;
  if (!opts.noFocus && rf && document.contains(rf) && typeof rf.focus === 'function') {
    try { rf.focus({ preventScroll: true }); } catch (e) {}
  }
}

function setQueueOpen(open) {
  open = !!open;
  state.queueOpen = open;
  const drawer = $('queueDrawer');
  const btn = $('queueBtn');
  if (drawer) drawer.classList.toggle('open', open);
  if (btn) {
    btn.classList.toggle('active', open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  if (open) renderQueue();
}

function handleNowPlayingArtActivate() {
  if (window.matchMedia && window.matchMedia('(max-width: 1180px)').matches) {
    openNowPlayingSheet();
    return;
  }
  const track = getCurrentTrack();
  if (track && track.type === 'youtube') {
    setVideoPreviewVisible(!state.videoPreviewVisible);
  }
}

function bindEvents() {
  // Artwork fallbacks without inline handlers, so strict CSP needs no 'unsafe-inline' scripts.
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.hasAttribute('data-thumb-fallback')) return;
    img.style.display = 'none';
    const fallback = img.nextElementSibling;
    if (fallback) fallback.style.display = 'flex';
  }, true);

  document.querySelectorAll('.nav-btn, .mobile-nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const view = btn.dataset.view;
      if (state.selectionMode) {
        state.selectionMode = false;
        state.selectedTrackIds.clear();
      }
      if (state.search) setSearchQuery('');
      closeNowPlayingSheet({ noFocus: true });
      document.querySelectorAll('.nav-btn, .mobile-nav-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.view === view);
      });

      state.view = view;
      state.currentPlaylistId = null;

      renderSidebar();
      renderContent();
    });
  });

  $('addSongsBtn').addEventListener('click', triggerFilePicker);
  $('addYoutubeBtn').addEventListener('click', showAddYouTubeModal);
  $('newPlaylistBtn').addEventListener('click', promptNewPlaylist);
  $('settingsBtn').addEventListener('click', showSettingsModal);
  $('settingsTopBtn').addEventListener('click', showSettingsModal);

  // Search (global when non-empty)
  let searchTimer = null;
  $('searchInput').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    const value = e.target.value;
    searchTimer = setTimeout(() => {
      if (state.selectionMode) {
        state.selectionMode = false;
        state.selectedTrackIds.clear();
      }
      state.search = value;
      renderContent();
    }, 100);
  });
  $('searchInput').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (e.target.value) {
        e.target.value = '';
        state.search = '';
        renderContent();
      } else {
        e.target.blur();
      }
    }
  });

  // Play/Pause
  $('playBtn').addEventListener('click', () => {
    if (state.isPlaying) pausePlayback();
    else resumePlayback();
  });

  // Next / Prev
  $('nextBtn').addEventListener('click', () => {
    const idx = getNextIndex();
    if (idx !== null) {
      state.queueIndex = idx;
      const id = state.queue[idx];
      if (id) playTrack(id, { fromQueue: true });
    }
  });

  $('prevBtn').addEventListener('click', () => {
    const engine = state.activeEngine;
    const time = engine === 'local' ? LocalEngine.getTime() : YouTubeEngine.getTime();
    if (time > 3) {
      seekToTime(0);
      return;
    }
    const idx = getPrevIndex();
    if (idx !== null) {
      state.queueIndex = idx;
      const id = state.queue[idx];
      if (id) playTrack(id, { fromQueue: true });
    }
  });

  // Shuffle & Repeat
  $('shuffleBtn').addEventListener('click', () => {
    state.shuffle = !state.shuffle;
    saveSetting('shuffle', state.shuffle);
    updatePlayerUI();
  });

  $('repeatBtn').addEventListener('click', () => {
    const cycle = { off: 'all', all: 'one', one: 'off' };
    state.repeat = cycle[state.repeat];
    saveSetting('repeat', state.repeat);
    updatePlayerUI();
  });

  // Progress seek
  const progressBar = $('progressBar');
  progressBar.addEventListener('mousedown', () => { isSeeking = true; });
  progressBar.addEventListener('touchstart', () => { isSeeking = true; }, { passive: true });

  progressBar.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    progressBar.style.setProperty('--pct', (val / 10) + '%');
    const engine = state.activeEngine;
    if (!engine) return;
    const dur = engine === 'local' ? LocalEngine.getDuration() : YouTubeEngine.getDuration();
    if (dur > 0) $('curTime').textContent = formatTime((val / 1000) * dur);
  });

  progressBar.addEventListener('change', (e) => {
    const val = Number(e.target.value);
    const engine = state.activeEngine;
    const dur = engine === 'local' ? LocalEngine.getDuration() : YouTubeEngine.getDuration();
    if (dur > 0) {
      seekToTime((val / 1000) * dur);
    }
    isSeeking = false;
    setTimeout(() => { saveCurrentResumePosition(true); refreshContinueStrip(); }, 400);
  });

  progressBar.addEventListener('mouseup', () => setTimeout(() => { isSeeking = false; }, 80));
  progressBar.addEventListener('touchend', () => setTimeout(() => { isSeeking = false; }, 80));

  // Volume (master volume passes through the sleep-timer fade)
  $('volumeBar').addEventListener('input', (e) => {
    setMasterVolume(Number(e.target.value) / 100, { persist: false });
  });
  $('volumeBar').addEventListener('change', () => {
    saveSetting('volume', state.volume);
    saveSetting('muted', state.muted);
  });

  $('muteBtn').addEventListener('click', () => {
    setMasterMuted(!state.muted);
  });

  // Speed pill & sleep timer
  $('speedBtn').addEventListener('click', cyclePlaybackRate);
  $('sleepBtn').addEventListener('click', showSleepModal);

  // Video preview buttons
  $('videoToggleBtn').addEventListener('click', () => {
    setVideoPreviewVisible(!state.videoPreviewVisible);
  });
  $('closeVideoBtn').addEventListener('click', () => setVideoPreviewVisible(false));
  $('npArtWrap').addEventListener('click', handleNowPlayingArtActivate);
  $('npArtWrap').addEventListener('keydown', (e) => {
    if (e.target !== $('npArtWrap')) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleNowPlayingArtActivate();
    }
  });

  // Mobile Now Playing sheet
  const mobileStrip = $('mobileNowPlaying');
  if (mobileStrip) mobileStrip.addEventListener('click', openNowPlayingSheet);
  const sheetOverlay = $('npSheetOverlay');
  if (sheetOverlay) {
    sheetOverlay.addEventListener('click', (e) => {
      if (e.target === sheetOverlay) closeNowPlayingSheet();
    });
  }
  const sheetClose = $('npSheetClose');
  if (sheetClose) sheetClose.addEventListener('click', () => closeNowPlayingSheet());
  const sheetQueueBtn = $('npSheetQueueBtn');
  if (sheetQueueBtn) {
    sheetQueueBtn.addEventListener('click', () => {
      closeNowPlayingSheet({ noFocus: true });
      setQueueOpen(true);
      const close = $('closeQueueBtn');
      if (close) { try { close.focus({ preventScroll: true }); } catch (e) {} }
    });
  }

  // Queue drawer
  $('queueBtn').addEventListener('click', () => {
    setQueueOpen(!state.queueOpen);
  });
  $('closeQueueBtn').addEventListener('click', () => {
    setQueueOpen(false);
    const qb = $('queueBtn');
    if (qb) { try { qb.focus({ preventScroll: true }); } catch (e) {} }
  });
  const clearQueueBtn = $('clearQueueBtn');
  if (clearQueueBtn) clearQueueBtn.addEventListener('click', clearQueue);

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented) return;
    if (modalStack.length > 0) return;
    const t = e.target;
    const tag = (t && t.tagName) || '';
    const editable = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable);
    if (editable) {
      if (e.key === 'Escape' && typeof t.blur === 'function') t.blur();
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) {
      if (e.code === 'ArrowRight') { e.preventDefault(); $('nextBtn').click(); }
      else if (e.code === 'ArrowLeft') { e.preventDefault(); $('prevBtn').click(); }
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      if (state.isPlaying) pausePlayback();
      else resumePlayback();
    } else if (e.key === '/') {
      e.preventDefault();
      if (state.selectionMode) exitSelectionMode();
      $('searchInput').focus();
    } else if (e.key === '?') {
      e.preventDefault();
      showShortcutsModal();
    } else if (e.key === ',') {
      e.preventDefault();
      showSettingsModal();
    } else if (e.key === 's' || e.key === 'S') {
      $('shuffleBtn').click();
    } else if (e.key === 'r' || e.key === 'R') {
      $('repeatBtn').click();
    } else if (e.key === 'm' || e.key === 'M') {
      $('muteBtn').click();
    } else if (e.key === 'v' || e.key === 'V') {
      const track = getCurrentTrack();
      if (track && track.type === 'youtube') setVideoPreviewVisible(!state.videoPreviewVisible);
    } else if (e.key === 't' || e.key === 'T') {
      handleTapTempo();
    } else if (e.key === 'n' || e.key === 'N') {
      $('nextBtn').click();
    } else if (e.key === 'p' || e.key === 'P') {
      $('prevBtn').click();
    } else if (e.code === 'ArrowRight') {
      e.preventDefault();
      if (e.shiftKey) $('nextBtn').click();
      else seekBy(5);
    } else if (e.code === 'ArrowLeft') {
      e.preventDefault();
      if (e.shiftKey) $('prevBtn').click();
      else seekBy(-5);
    } else if (e.code === 'ArrowUp') {
      e.preventDefault();
      adjustVolumeBy(0.05);
    } else if (e.code === 'ArrowDown') {
      e.preventDefault();
      adjustVolumeBy(-0.05);
    } else if (e.key === 'Escape') {
      if (isFocusModeActive()) {
        e.preventDefault();
        leaveFocusMode();
      } else if (state.queueOpen) {
        setQueueOpen(false);
        const qb = $('queueBtn');
        if (qb) { try { qb.focus({ preventScroll: true }); } catch (err) {} }
      } else if (isNowPlayingSheetOpen()) closeNowPlayingSheet();
      else if (state.selectionMode) exitSelectionMode();
    }
  });

  // Persist the listening position when leaving the page. Focus/visibility
  // driven pausing of visual work is handled centrally by AppActivity.
  window.addEventListener('pagehide', () => saveCurrentResumePosition(true));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveCurrentResumePosition(true);
  });

  // System tray menu actions dispatched by the desktop shell.
  window.addEventListener('monochrome-tray', (e) => handleTrayAction(e && e.detail));

  // Media Session action handlers
  if ('mediaSession' in navigator) {
    const safeSet = (action, handler) => {
      try { navigator.mediaSession.setActionHandler(action, handler); } catch (e) {}
    };
    safeSet('play', () => resumePlayback());
    safeSet('pause', () => pausePlayback());
    safeSet('nexttrack', () => $('nextBtn').click());
    safeSet('previoustrack', () => $('prevBtn').click());
    safeSet('seekbackward', (d) => seekBy(-((d && d.seekOffset) || 10)));
    safeSet('seekforward', (d) => seekBy((d && d.seekOffset) || 10));
    safeSet('seekto', (d) => { if (d && typeof d.seekTime === 'number') seekToTime(d.seekTime); });
    safeSet('stop', () => { if (state.isPlaying) pausePlayback(); });
  }
}
