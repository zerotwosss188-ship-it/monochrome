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
};
