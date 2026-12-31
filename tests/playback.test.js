import { describe, it, expect, vi } from 'vitest';
import { loadApp } from './helpers/app-context.js';

function setupQueue() {
  const app = loadApp(['01-state-utils.js', '08-playback-queue.js']);
  const spies = {
    localPlay: vi.fn(async () => {}),
    localRelease: vi.fn(),
    localPause: vi.fn(),
    ensureCtx: vi.fn(),
    updatePlayerUI: vi.fn(),
    refreshContinueStrip: vi.fn(),
    startVisualizer: vi.fn(),
    stopVisualizer: vi.fn(),
    clearVisualizerCanvas: vi.fn(),
    saveTrack: vi.fn(async () => {}),
    toast: vi.fn(),
    ytPlay: vi.fn(async () => {}),
    ytPause: vi.fn(),
    ytUnload: vi.fn(),
    applyRememberedBpm: vi.fn(),
    updateProgressUI: vi.fn(),
    updateMediaSession: vi.fn(),
    renderQueue: vi.fn(),
    syncOutputVolume: vi.fn(),
  };

  const local = {
    currentTrackId: 'local_1',
    released: true,
    time: 30,
    duration: 120,
    isReleased: vi.fn(() => local.released),
    getTime: vi.fn(() => local.time),
    getDuration: vi.fn(() => local.duration),
    play: spies.localPlay,
    release: spies.localRelease,
    pause: spies.localPause,
    ensureAudioContext: spies.ensureCtx,
  };

  app.define('LocalEngine', local);
  app.define('YouTubeEngine', {
    play: spies.ytPlay,
    pause: spies.ytPause,
    unload: spies.ytUnload,
    ready: false,
    player: null,
  });
  app.define('PulseEngine', { resetHistory: vi.fn() });
  app.define('tapTimes', []);
  Object.entries(spies).forEach(([name, fn]) => app.define(name, fn));

  const localTrack = {
    id: 'local_1',
    type: 'local',
    title: 'Local Track',
    duration: 120,
    resumeAt: 30,
    blob: new Blob(['x']),
  };
  const ytTrack = {
    id: 'yt_1',
    type: 'youtube',
    title: 'YouTube Track',
    videoId: 'dQw4w9WgXcQ',
    duration: 200,
    resumeAt: 0,
  };
  app.sandbox.__localTrack = localTrack;
  app.sandbox.__ytTrack = ytTrack;
  app.run(`
    state.tracks.set('local_1', __localTrack);
    state.tracks.set('yt_1', __ytTrack);
    state.queue = ['local_1'];
    state.queueIndex = 0;
    state.currentTrackId = 'local_1';
    state.activeEngine = 'local';
    state.isPlaying = false;
    state.repeat = 'off';
    state.shuffle = false;
  `);

  return { app, spies, local, localTrack, ytTrack };
}

describe('local idle teardown in playback flows', () => {
  it('releases the local audio pipeline when playback pauses', () => {
    const { app, spies, local } = setupQueue();
    local.released = false;
    app.run('state.isPlaying = true;');

    app.call('pausePlayback');

    expect(spies.localRelease).toHaveBeenCalledTimes(1);
    expect(spies.localPause).not.toHaveBeenCalled();
    expect(spies.stopVisualizer).toHaveBeenCalledTimes(1);
    expect(spies.updatePlayerUI).toHaveBeenCalledTimes(1);
    expect(app.run('state.isPlaying')).toBe(false);
    expect(app.run('state.activeEngine')).toBe('local');
  });

  it('reloads a released local engine at the exact paused position on resume', () => {
    const { app, spies, local, localTrack } = setupQueue();
    local.released = true;
    local.time = 2.5;
    local.currentTrackId = 'local_1';

    app.call('resumePlayback');

    expect(spies.localPlay).toHaveBeenCalledTimes(1);
    expect(spies.localPlay.mock.calls[0][0]).toBe(localTrack);
    expect(spies.localPlay.mock.calls[0][1]).toBe(2.5);
    expect(spies.ensureCtx).not.toHaveBeenCalled();
    expect(spies.startVisualizer).toHaveBeenCalledTimes(1);
    expect(app.run('state.isPlaying')).toBe(true);
  });

  it('restarts instead of resuming when the paused position is at the end', () => {
    const { app, spies, local, localTrack } = setupQueue();
    local.released = true;
    local.time = 118;
    local.duration = 120;
    local.currentTrackId = 'local_1';

    app.call('resumePlayback');

    expect(spies.localPlay).toHaveBeenCalledWith(localTrack, 0);
  });

  it('releases the local pipeline when switching to YouTube', async () => {
    const { app, spies, local, ytTrack } = setupQueue();
    local.released = false;
    app.run('state.isPlaying = true;');

    await app.call('playTrack', 'yt_1', {});

    expect(spies.localPause).toHaveBeenCalledTimes(1);
    expect(spies.localRelease).toHaveBeenCalledTimes(1);
    expect(spies.ytPlay).toHaveBeenCalledTimes(1);
    expect(spies.ytPlay.mock.calls[0][0]).toBe(ytTrack);
    expect(spies.ytPlay.mock.calls[0][1]).toBe(0);
    expect(app.run('state.activeEngine')).toBe('youtube');
    expect(app.run('state.isPlaying')).toBe(true);
  });

  it('releases the local pipeline when the queue finishes', () => {
    const { app, spies, local } = setupQueue();
    local.released = false;
    app.run('state.isPlaying = true;');

    app.call('onTrackEnded');

    expect(spies.localRelease).toHaveBeenCalledTimes(1);
    expect(spies.updatePlayerUI).toHaveBeenCalledTimes(1);
    expect(app.run('state.isPlaying')).toBe(false);
  });
});
