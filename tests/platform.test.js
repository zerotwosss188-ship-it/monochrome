import { describe, it, expect, vi } from 'vitest';
import { loadApp } from './helpers/app-context.js';

describe('MonochromeNative desktop bridge', () => {
  it('stays in browser mode without a Tauri runtime', () => {
    const app = loadApp(['00-platform.js']);
    expect(app.run('MonochromeNative.isDesktop()')).toBe(false);
  });

  it('ignores an incomplete Tauri global', () => {
    const app = loadApp(['00-platform.js'], {
      globals: { __TAURI__: { core: {} } },
    });
    expect(app.run('MonochromeNative.isDesktop()')).toBe(false);
  });

  it('routes the allowlisted commands to the Tauri invoke bridge', async () => {
    const invoke = vi.fn().mockResolvedValue({ ok: true });
    const app = loadApp(['00-platform.js'], {
      globals: { __TAURI__: { core: { invoke } } },
    });

    expect(app.run('MonochromeNative.isDesktop()')).toBe(true);

    await app.call('MonochromeNative.saveTextFile', 'backup.json', '{"a":1}');
    await app.call('MonochromeNative.exportAudioFiles', [{ name: 'a.mp3', dataBase64: 'AA==' }]);
    await app.call('MonochromeNative.fetchYouTubeMetadata', 'video', 'dQw4w9WgXcQ');
    await app.call('MonochromeNative.setCloseToTray', false);
    await app.call('MonochromeNative.setPlaybackActive', true);
    await app.call('MonochromeNative.getAutostartEnabled');
    await app.call('MonochromeNative.setAutostartEnabled', true);

    expect(invoke.mock.calls).toEqual([
      ['save_text_file', { suggestedName: 'backup.json', contents: '{"a":1}' }],
      ['export_audio_files', { files: [{ name: 'a.mp3', dataBase64: 'AA==' }] }],
      ['fetch_youtube_metadata', { kind: 'video', id: 'dQw4w9WgXcQ' }],
      ['set_close_to_tray', { enabled: false }],
      ['set_playback_active', { active: true }],
      ['get_autostart_enabled', {}],
      ['set_autostart_enabled', { enabled: true }],
    ]);
  });

  it('syncs playback activity only when the value changes', async () => {
    const invoke = vi.fn().mockResolvedValue(true);
    const app = loadApp(['00-platform.js', '01-state-utils.js'], {
      globals: { __TAURI__: { core: { invoke } } },
    });

    app.run('state.isPlaying = false; syncPlaybackActive(); syncPlaybackActive();');
    app.run('state.isPlaying = true; syncPlaybackActive();');
    app.run('state.isPlaying = false; syncPlaybackActive();');
    await Promise.resolve();

    expect(invoke.mock.calls).toEqual([
      ['set_playback_active', { active: false }],
      ['set_playback_active', { active: true }],
      ['set_playback_active', { active: false }],
    ]);
  });

  it('syncs close-to-tray and startup state into the desktop shell', async () => {
    const invoke = vi.fn(async (command) => {
      if (command === 'get_autostart_enabled') return true;
      return false;
    });
    const app = loadApp(['00-platform.js', '01-state-utils.js'], {
      globals: { __TAURI__: { core: { invoke } } },
    });
    app.run('state.closeToTray = false;');

    await app.call('syncDesktopPreferences');

    expect(invoke.mock.calls).toEqual([
      ['set_close_to_tray', { enabled: false }],
      ['get_autostart_enabled', {}],
    ]);
    expect(app.run('state.launchAtStartup')).toBe(true);
  });

  it('keeps desktop preference and playback sync a no-op in the browser', async () => {
    const app = loadApp(['00-platform.js', '01-state-utils.js']);
    await app.call('syncDesktopPreferences');
    app.run('state.isPlaying = true; syncPlaybackActive();');
    expect(app.run('state.closeToTray')).toBe(true);
    expect(app.run('state.launchAtStartup')).toBe(false);
  });
});
