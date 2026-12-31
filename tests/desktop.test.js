import { describe, it, expect, vi } from 'vitest';
import { loadApp } from './helpers/app-context.js';

describe('YouTube playlists on Playlists page and sidebar', () => {
  it('derives entries from sources and tracks without storing mirror playlists', () => {
    const app = loadApp(['00-platform.js', '01-state-utils.js', '11-render-shared.js']);
    app.run(`
      state.youtubeSources.set('yts_b', { id: 'yts_b', title: 'Later Mix', videoIds: ['v1', 'v2'], addedAt: 20 });
      state.youtubeSources.set('yts_empty', { id: 'yts_empty', title: 'Empty', videoIds: [], addedAt: 5 });
      state.youtubeSources.set('yts_a', { id: 'yts_a', title: 'First Mix', videoIds: ['v3'], addedAt: 10 });
      state.tracks.set('yt_v1', { id: 'yt_v1', type: 'youtube', videoId: 'v1', youtubeSourceId: 'yts_b', addedAt: 21 });
      state.tracks.set('yt_v2', { id: 'yt_v2', type: 'youtube', videoId: 'v2', youtubeSourceId: 'yts_b', addedAt: 22 });
      state.tracks.set('yt_v3', { id: 'yt_v3', type: 'youtube', videoId: 'v3', youtubeSourceId: 'yts_a', addedAt: 11 });
      state.tracks.set('loc1', { id: 'loc1', type: 'local', title: 'Local', addedAt: 1 });
      state.tracks.set('yt_solo', { id: 'yt_solo', type: 'youtube', videoId: 'v9', youtubeSourceId: null, addedAt: 2 });
      state.playlists.set('pl1', { id: 'pl1', name: 'Mine', trackIds: [], createdAt: 1 });
    `);

    const raw = app.run(`JSON.stringify(getYouTubePlaylistEntries().map((e) => ({
      id: e.source.id,
      title: e.source.title,
      tracks: e.tracks.map((t) => t.id),
    })))`);

    expect(JSON.parse(raw)).toEqual([
      { id: 'yts_a', title: 'First Mix', tracks: ['yt_v3'] },
      { id: 'yts_b', title: 'Later Mix', tracks: ['yt_v1', 'yt_v2'] },
    ]);
    expect(app.run('state.playlists.size')).toBe(1);
  });
});

describe('tray menu actions', () => {
  function setup() {
    const app = loadApp(['00-platform.js', '01-state-utils.js', '22-events.js']);
    const spies = {
      pause: vi.fn(),
      resume: vi.fn(),
      next: vi.fn(),
      previous: vi.fn(),
    };
    app.define('pausePlayback', spies.pause);
    app.define('resumePlayback', spies.resume);
    app.define('$', (id) => {
      if (id === 'nextBtn') return { click: spies.next };
      if (id === 'prevBtn') return { click: spies.previous };
      return null;
    });
    return { app, spies };
  }

  it('toggles playback and skips tracks', () => {
    const { app, spies } = setup();
    app.run('state.isPlaying = true;');
    app.run('handleTrayAction("play-pause")');
    expect(spies.pause).toHaveBeenCalledTimes(1);

    app.run('state.isPlaying = false;');
    app.run('handleTrayAction("play-pause")');
    expect(spies.resume).toHaveBeenCalledTimes(1);

    app.run('handleTrayAction("next")');
    app.run('handleTrayAction("previous")');
    app.run('handleTrayAction("unknown")');
    expect(spies.next).toHaveBeenCalledTimes(1);
    expect(spies.previous).toHaveBeenCalledTimes(1);
  });
});

describe('desktop and startup settings', () => {
  function loadDesktopSettings(invoke) {
    const app = loadApp(['00-platform.js', '01-state-utils.js', '21-settings-modal.js'], {
      globals: { __TAURI__: { core: { invoke } } },
    });
    const spies = {
      saveSetting: vi.fn(async () => {}),
      toast: vi.fn(),
    };
    app.define('saveSetting', spies.saveSetting);
    app.define('toast', spies.toast);
    return { app, spies };
  }

  it('persists and syncs close-to-tray, reverting when the shell rejects it', async () => {
    const invoke = vi.fn().mockResolvedValue(true);
    const { app, spies } = loadDesktopSettings(invoke);

    expect(app.run('state.closeToTray')).toBe(true);
    const disabled = await app.call('applyCloseToTraySetting', false);
    expect(disabled).toBe(false);
    expect(app.run('state.closeToTray')).toBe(false);
    expect(invoke).toHaveBeenCalledWith('set_close_to_tray', { enabled: false });
    expect(spies.saveSetting).toHaveBeenCalledWith('closeToTray', false);

    invoke.mockRejectedValueOnce(new Error('ipc down'));
    const reverted = await app.call('applyCloseToTraySetting', true);
    expect(reverted).toBe(false);
    expect(app.run('state.closeToTray')).toBe(false);
    expect(spies.toast).toHaveBeenCalledWith('Could not change close-to-tray behavior', 'error');
  });

  it('toggles Windows startup and re-reads the real state on failure', async () => {
    let registered = false;
    const invoke = vi.fn(async (command) => {
      if (command === 'set_autostart_enabled') return true;
      if (command === 'get_autostart_enabled') return registered;
      return null;
    });
    const { app, spies } = loadDesktopSettings(invoke);

    expect(app.run('state.launchAtStartup')).toBe(false);
    const enabled = await app.call('applyLaunchAtStartupSetting', true);
    expect(enabled).toBe(true);
    expect(app.run('state.launchAtStartup')).toBe(true);
    expect(invoke).toHaveBeenCalledWith('set_autostart_enabled', { enabled: true });
    expect(spies.toast.mock.calls[0][0]).toContain('launch at Windows startup');

    registered = true;
    invoke.mockRejectedValueOnce(new Error('registry denied'));
    const afterFailure = await app.call('applyLaunchAtStartupSetting', false);
    expect(afterFailure).toBe(true);
    expect(invoke).toHaveBeenLastCalledWith('get_autostart_enabled', {});
    expect(spies.toast).toHaveBeenCalledWith('Could not change startup setting', 'error');
  });

  it('disables startup registration when erasing all data', async () => {
    const invoke = vi.fn().mockResolvedValue(false);
    const app = loadApp(['00-platform.js', '01-state-utils.js', '20-backup.js'], {
      globals: { __TAURI__: { core: { invoke } }, setTimeout: () => 0 },
    });
    const spies = {
      pausePlayback: vi.fn(),
      stopSleepTimerInterval: vi.fn(),
      idbClear: vi.fn(async () => {}),
      toast: vi.fn(),
    };
    Object.entries(spies).forEach(([name, fn]) => app.define(name, fn));
    app.run('state.isPlaying = true;');
    await app.call('resetAllData');
    expect(invoke).toHaveBeenCalledWith('set_autostart_enabled', { enabled: false });
    expect(spies.pausePlayback).toHaveBeenCalledTimes(1);
  });
});
