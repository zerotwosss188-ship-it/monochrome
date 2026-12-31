'use strict';

/* ============================================================================
   DESKTOP BRIDGE
   Uses the Tauri shell when present and falls back to browser APIs otherwise.
   Commands are limited to the allowlisted Rust handlers in src-tauri/src/lib.rs.
   ============================================================================ */
const MonochromeNative = {
  isDesktop() {
    return !!(window.__TAURI__ && window.__TAURI__.core &&
      typeof window.__TAURI__.core.invoke === 'function');
  },

  invoke(command, args) {
    return window.__TAURI__.core.invoke(command, args || {});
  },

  saveTextFile(suggestedName, contents) {
    return this.invoke('save_text_file', { suggestedName, contents });
  },

  exportAudioFiles(files) {
    return this.invoke('export_audio_files', { files });
  },

  fetchYouTubeMetadata(kind, id) {
    return this.invoke('fetch_youtube_metadata', { kind, id });
  },

  setCloseToTray(enabled) {
    return this.invoke('set_close_to_tray', { enabled: !!enabled });
  },

  setPlaybackActive(active) {
    return this.invoke('set_playback_active', { active: !!active });
  },

  getAutostartEnabled() {
    return this.invoke('get_autostart_enabled');
  },

  setAutostartEnabled(enabled) {
    return this.invoke('set_autostart_enabled', { enabled: !!enabled });
  },
};

// Tells the native shell whether playback is active so it only suspends the
// hidden webview while idle. Sends only when the value changes.
let lastDesktopPlaybackActive = null;
function syncPlaybackActive() {
  if (!MonochromeNative.isDesktop()) return;
  const active = !!state.isPlaying;
  if (lastDesktopPlaybackActive === active) return;
  lastDesktopPlaybackActive = active;
  MonochromeNative.setPlaybackActive(active).catch((err) => {
    lastDesktopPlaybackActive = null;
    console.error('Could not sync playback state:', err);
  });
}

// Applies saved desktop preferences to the native shell after settings load.
// No-op in the browser preview.
async function syncDesktopPreferences() {
  if (!MonochromeNative.isDesktop()) return;
  try {
    await MonochromeNative.setCloseToTray(!!state.closeToTray);
  } catch (e) {
    console.error('Could not sync close-to-tray preference:', e);
  }
  try {
    state.launchAtStartup = !!(await MonochromeNative.getAutostartEnabled());
  } catch (e) {
    console.error('Could not read startup preference:', e);
  }
}
