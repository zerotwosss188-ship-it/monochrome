'use strict';

/* ============================================================================
   FOCUS MODE — immersive fullscreen shell
   Focus Mode hides the app chrome and asks the window to go fullscreen. The
   native Tauri window API is used in the desktop app; browsers fall back to
   the document Fullscreen API. Leaving Focus Mode restores the previous view
   and only exits fullscreen if Monochrome entered it.
   ============================================================================ */
let focusLastNonFocusView = 'library';
let focusLastNonFocusPlaylistId = null;
let focusReturnView = 'library';
let focusReturnPlaylistId = null;
let focusFullscreenToken = 0;
let focusNativeFullscreenActive = false;
let focusNativeWasFullscreen = false;
let focusHtmlFullscreenActive = false;

function isFocusModeActive() {
  return document.documentElement.classList.contains('focus-mode');
}

function getFocusWindow() {
  try {
    const tauri = window.__TAURI__;
    if (tauri && tauri.window && typeof tauri.window.getCurrentWindow === 'function') {
      return tauri.window.getCurrentWindow();
    }
  } catch (e) {}
  return null;
}

async function enterFocusImmersive() {
  if (isFocusModeActive()) return;
  focusReturnView = focusLastNonFocusView || 'library';
  focusReturnPlaylistId = focusReturnView === 'playlists' ? focusLastNonFocusPlaylistId : null;
  if (state.queueOpen && typeof setQueueOpen === 'function') setQueueOpen(false);

  document.documentElement.classList.add('focus-mode');
  const token = ++focusFullscreenToken;
  const win = getFocusWindow();

  if (win && typeof win.setFullscreen === 'function') {
    try {
      let alreadyFullscreen = false;
      if (typeof win.isFullscreen === 'function') {
        try { alreadyFullscreen = !!(await win.isFullscreen()); } catch (e) {}
      }
      if (token !== focusFullscreenToken || !isFocusModeActive()) return;
      focusNativeWasFullscreen = alreadyFullscreen;
      if (alreadyFullscreen) return;
      await win.setFullscreen(true);
      if (token === focusFullscreenToken && isFocusModeActive()) {
        focusNativeFullscreenActive = true;
      } else if (!isFocusModeActive()) {
        // Focus was left while the fullscreen request was still in flight.
        try { await win.setFullscreen(false); } catch (e) {}
      }
    } catch (e) {}
    return;
  }

  const root = document.documentElement;
  if (typeof root.requestFullscreen !== 'function') return;
  try {
    await root.requestFullscreen();
    if (token === focusFullscreenToken && isFocusModeActive()) {
      focusHtmlFullscreenActive = true;
    } else if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
      try { await document.exitFullscreen(); } catch (e) {}
    }
  } catch (e) {
    if (token === focusFullscreenToken) focusHtmlFullscreenActive = false;
  }
}

async function exitFocusImmersive() {
  if (!isFocusModeActive()) return;
  focusFullscreenToken += 1;
  document.documentElement.classList.remove('focus-mode');

  const pending = [];
  const win = getFocusWindow();
  if (focusNativeFullscreenActive) {
    const shouldRestore = !focusNativeWasFullscreen;
    focusNativeFullscreenActive = false;
    if (shouldRestore && win && typeof win.setFullscreen === 'function') {
      try { pending.push(Promise.resolve(win.setFullscreen(false)).catch(() => {})); } catch (e) {}
    }
  }
  if (focusHtmlFullscreenActive) {
    focusHtmlFullscreenActive = false;
    if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
      try { pending.push(Promise.resolve(document.exitFullscreen()).catch(() => {})); } catch (e) {}
    }
  }
  if (pending.length) await Promise.all(pending);
}

function leaveFocusMode() {
  const targetView = focusReturnView || focusLastNonFocusView || 'library';
  const targetPlaylistId = targetView === 'playlists' ? focusReturnPlaylistId : null;
  if (state.search && typeof setSearchQuery === 'function') setSearchQuery('');
  if (state.selectionMode) {
    state.selectionMode = false;
    if (state.selectedTrackIds) state.selectedTrackIds.clear();
  }
  state.view = targetView;
  state.currentPlaylistId = targetPlaylistId;
  document.querySelectorAll('.nav-btn, .mobile-nav-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === targetView);
  });
  exitFocusImmersive();
  if (typeof renderSidebar === 'function') renderSidebar();
  if (typeof renderContent === 'function') renderContent();

  const navBtn = typeof document.querySelector === 'function'
    ? document.querySelector('.nav-btn[data-view="' + targetView + '"], .mobile-nav-btn[data-view="' + targetView + '"]')
    : null;
  if (navBtn && typeof navBtn.focus === 'function') {
    try { navBtn.focus({ preventScroll: true }); } catch (e) {}
  }
}

// If the browser leaves fullscreen on its own (for example via an OS gesture),
// treat it as leaving Focus Mode instead of stranding the hidden app chrome.
if (typeof document.addEventListener === 'function') {
  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement) return;
    if (!focusHtmlFullscreenActive) return;
    focusHtmlFullscreenActive = false;
    if (isFocusModeActive()) leaveFocusMode();
  });
}
