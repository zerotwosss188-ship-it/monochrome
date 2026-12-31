import { describe, it, expect, vi } from 'vitest';
import { loadApp } from './helpers/app-context.js';

const PULSE_SCRIPTS = ['00-platform.js', '01-state-utils.js', '10-visualizer-pulse.js'];

function loadPulseApp() {
  const app = loadApp(PULSE_SCRIPTS);
  const saveSetting = vi.fn(async () => {});
  const saveTrack = vi.fn(async () => {});
  const saveYouTubeSource = vi.fn(async () => {});
  app.define('saveSetting', saveSetting);
  app.define('saveTrack', saveTrack);
  app.define('saveYouTubeSource', saveYouTubeSource);
  app.define('getCurrentTrack', () => app.run('state.tracks.get(state.currentTrackId) || null'));
  return { app, saveSetting, saveTrack, saveYouTubeSource };
}

function addYtTrack(app, withSource = true) {
  app.run(`
    state.youtubeSources.set('src1', { id: 'src1', playlistId: 'PL1', title: 'List', videoIds: ['dQw4w9WgXcQ'] });
    state.tracks.set('yt1', {
      id: 'yt1',
      type: 'youtube',
      videoId: 'dQw4w9WgXcQ',
      youtubeSourceId: ${withSource ? "'src1'" : 'null'},
      title: 'Track',
    });
    state.currentTrackId = 'yt1';
  `);
}

describe('PulseEngine tempo controls', () => {
  it('rounds and clamps BPM while persisting the default', async () => {
    const { app, saveSetting } = loadPulseApp();

    app.run('PulseEngine.setBpm(250)');
    expect(app.run('state.pulseBpm')).toBe(180);
    expect(app.run('state.pulseDefaultBpm')).toBe(180);
    expect(saveSetting).toHaveBeenLastCalledWith('pulseBpm', 180);

    app.run('PulseEngine.setBpm(12)');
    expect(app.run('state.pulseBpm')).toBe(60);
    expect(saveSetting).toHaveBeenLastCalledWith('pulseBpm', 60);

    app.run('PulseEngine.setBpm(97.6)');
    expect(app.run('state.pulseBpm')).toBe(98);
  });

  it('can apply a per-track BPM without changing the saved default', async () => {
    const { app, saveSetting } = loadPulseApp();
    app.run('PulseEngine.setBpm(135, { persistDefault: false })');
    expect(app.run('state.pulseBpm')).toBe(135);
    expect(app.run('state.pulseDefaultBpm')).toBe(100);
    expect(saveSetting).not.toHaveBeenCalled();
  });

  it('accepts only known intensity levels', async () => {
    const { app, saveSetting } = loadPulseApp();
    app.run('PulseEngine.setIntensity("nope")');
    expect(app.run('state.pulseIntensity')).toBe('balanced');

    app.run('PulseEngine.setIntensity("intense")');
    expect(app.run('state.pulseIntensity')).toBe('intense');
    expect(saveSetting).toHaveBeenCalledWith('pulseIntensity', 'intense');
  });
});

describe('PulseEngine DOM writes', () => {
  it('scopes pulse variables to the player bar and Now Playing panel', () => {
    const { app } = loadPulseApp();
    const rootSet = vi.fn();
    const playerBar = { style: { setProperty: vi.fn() } };
    const npPanel = { style: { setProperty: vi.fn() } };
    app.sandbox.document.documentElement.style.setProperty = rootSet;
    app.sandbox.document.querySelector = (sel) => (sel === '.player-bar' ? playerBar : null);
    app.sandbox.document.getElementById = (id) => (id === 'npPanel' ? npPanel : null);
    let rafCb = null;
    app.sandbox.requestAnimationFrame = (cb) => { rafCb = cb; return 1; };
    app.define('YouTubeEngine', { getTime: () => 1 });

    app.run("state.activeEngine = 'youtube'; state.isPlaying = true; state.pulseEnabled = true; state.pulseBpm = 100; state.pulseIntensity = 'balanced';");
    app.run('PulseEngine.onPlaybackChange()');
    expect(typeof rafCb).toBe('function');
    rafCb(1000);

    const props = (scope) => scope.style.setProperty.mock.calls.map(([name]) => name);
    expect(props(playerBar)).toContain('--pulse-boom');
    expect(props(playerBar)).toContain('--pulse');
    expect(props(npPanel)).toContain('--pulse-boom');
    expect(props(npPanel)).toContain('--pulse');
    expect(rootSet).not.toHaveBeenCalled();
  });

  it('caps pulse updates to about 30 fps', () => {
    const { app } = loadPulseApp();
    const playerBar = { style: { setProperty: vi.fn() } };
    app.sandbox.document.querySelector = (sel) => (sel === '.player-bar' ? playerBar : null);
    app.sandbox.document.getElementById = () => null;
    let rafCb = null;
    app.sandbox.requestAnimationFrame = (cb) => { rafCb = cb; return 1; };
    app.define('YouTubeEngine', { getTime: () => 0 });

    app.run("state.activeEngine = 'youtube'; state.isPlaying = true; state.pulseEnabled = true; state.pulseBpm = 100; state.pulseIntensity = 'balanced';");
    app.run('PulseEngine.onPlaybackChange()');
    rafCb(1000);
    const afterFirst = playerBar.style.setProperty.mock.calls.length;
    expect(afterFirst).toBeGreaterThan(0);

    // Frames inside the 33 ms window are skipped without touching the DOM.
    rafCb(1010);
    expect(playerBar.style.setProperty.mock.calls.length).toBe(afterFirst);

    // The next frame past the window publishes again.
    rafCb(1040);
    expect(playerBar.style.setProperty.mock.calls.length).toBeGreaterThan(afterFirst);
  });
});

describe('Focus Mode pulse', () => {
  function makeScope() {
    return { style: { setProperty: vi.fn() } };
  }
  function lastVar(scope, name) {
    const calls = scope.style.setProperty.mock.calls.filter(([prop]) => prop === name);
    return calls.length ? Number(calls[calls.length - 1][1]) : null;
  }
  function runFirstYtTick(app, { focus, playerBar, npPanel, focusView }) {
    app.sandbox.document.querySelector = (sel) => (sel === '.player-bar' ? playerBar : null);
    app.sandbox.document.getElementById = (id) => {
      if (id === 'npPanel') return npPanel;
      if (id === 'focusView' && focus) return focusView;
      return null;
    };
    let rafCb = null;
    app.sandbox.requestAnimationFrame = (cb) => { rafCb = cb; return 1; };
    app.define('YouTubeEngine', { getTime: () => 1 });
    app.run("state.activeEngine = 'youtube'; state.isPlaying = true; state.pulseEnabled = true; state.pulseBpm = 100; state.pulseIntensity = 'calm';");
    if (focus) app.run("document.documentElement.classList.add('focus-mode')");
    app.run('PulseEngine.onPlaybackChange()');
    rafCb(1000);
    return rafCb;
  }

  it('pulses the Focus stage at full strength regardless of the Calm intensity setting', () => {
    const regular = loadPulseApp();
    const regularBar = makeScope();
    const regularPanel = makeScope();
    runFirstYtTick(regular.app, { focus: false, playerBar: regularBar, npPanel: regularPanel, focusView: makeScope() });
    const calmBoom = lastVar(regularBar, '--pulse-boom');

    const focused = loadPulseApp();
    const focusBar = makeScope();
    const focusPanel = makeScope();
    const focusView = makeScope();
    runFirstYtTick(focused.app, { focus: true, playerBar: focusBar, npPanel: focusPanel, focusView });

    const focusBoom = lastVar(focusView, '--pulse-boom');
    expect(focusBoom).toBeGreaterThan(0.1);
    expect(focusBoom).toBeGreaterThan(calmBoom * 1.7);
    expect(lastVar(focusView, '--pulse')).toBeGreaterThan(0);
    expect(focusBar.style.setProperty).not.toHaveBeenCalled();
    expect(focusPanel.style.setProperty).not.toHaveBeenCalled();
  });

  it('returns pulse writes to the player chrome after Focus Mode closes', () => {
    const { app } = loadPulseApp();
    const playerBar = makeScope();
    const npPanel = makeScope();
    const focusView = makeScope();
    const nextFrame = runFirstYtTick(app, { focus: true, playerBar, npPanel, focusView });
    expect(focusView.style.setProperty).toHaveBeenCalled();

    app.run("document.documentElement.classList.remove('focus-mode')");
    const focusWritesBefore = focusView.style.setProperty.mock.calls.length;
    nextFrame(1040);

    expect(playerBar.style.setProperty.mock.calls.length).toBeGreaterThan(0);
    expect(npPanel.style.setProperty.mock.calls.length).toBeGreaterThan(0);
    expect(focusView.style.setProperty.mock.calls.length).toBe(focusWritesBefore);
  });
});

describe('Performance mode', () => {
  it('stops pulse updates even when enabled and focused', () => {
    const { app } = loadPulseApp();
    app.sandbox.document.querySelector = () => null;
    app.sandbox.document.getElementById = () => null;
    let rafCb = null;
    let rafCount = 0;
    app.sandbox.requestAnimationFrame = (cb) => { rafCb = cb; rafCount += 1; return 1; };
    app.define('YouTubeEngine', { getTime: () => 0 });

    app.run("state.activeEngine = 'youtube'; state.isPlaying = true; state.pulseEnabled = true; state.pulseBpm = 100; state.pulseIntensity = 'balanced';");
    app.run('PulseEngine.onPlaybackChange()');
    rafCb(1000);
    const scheduled = rafCount;

    app.run('state.performanceMode = true; PulseEngine.onPlaybackChange();');
    expect(app.sandbox.document.documentElement.classList.contains('pulse-on')).toBe(false);
    rafCb(1100);
    expect(rafCount).toBe(scheduled);
  });

  it('persists while disabled and toggles the pulse-on class', () => {
    const { app, saveSetting } = loadPulseApp();
    app.run('state.pulseEnabled = true; state.isPlaying = false;');

    app.run('setPerformanceMode(true)');
    expect(app.run('state.performanceMode')).toBe(true);
    expect(saveSetting).toHaveBeenLastCalledWith('performanceMode', true);
    expect(app.run('document.documentElement.classList.contains("perf-mode")')).toBe(true);
    expect(app.run('document.documentElement.classList.contains("pulse-on")')).toBe(false);

    app.run('setPerformanceMode(false)');
    expect(app.run('state.performanceMode')).toBe(false);
    expect(app.run('document.documentElement.classList.contains("perf-mode")')).toBe(false);
    expect(app.run('document.documentElement.classList.contains("pulse-on")')).toBe(true);
  });
});

describe('remembered and tapped BPM', () => {
  it('prefers per-track BPM, falls back to its playlist source, and clamps values', async () => {
    const { app } = loadPulseApp();
    addYtTrack(app, true);
    expect(app.run('getRememberedBpmForTrack(state.tracks.get("yt1"))')).toBeNull();

    app.run('state.youtubeSources.get("src1").pulseBpm = 128');
    expect(app.run('getRememberedBpmForTrack(state.tracks.get("yt1"))')).toBe(128);

    app.run('state.tracks.get("yt1").pulseBpm = 500');
    expect(app.run('getRememberedBpmForTrack(state.tracks.get("yt1"))')).toBe(180);
    expect(app.run('getRememberedBpmForTrack({ type: "local", pulseBpm: 120 })')).toBeNull();
    expect(app.run('getRememberedBpmForTrack(null)')).toBeNull();
  });

  it('locks a tapped tempo to the current YouTube track and its source', async () => {
    const { app, saveTrack, saveYouTubeSource } = loadPulseApp();
    addYtTrack(app, true);

    app.clock.now = 0;
    app.run('handleTapTempo()');
    app.clock.now = 500;
    app.run('handleTapTempo()');
    app.clock.now = 1000;
    app.run('handleTapTempo()');

    expect(app.run('state.pulseBpm')).toBe(120);
    expect(app.run('state.pulseDefaultBpm')).toBe(100);
    expect(app.run('state.tracks.get("yt1").pulseBpm')).toBe(120);
    expect(app.run('state.youtubeSources.get("src1").pulseBpm')).toBe(120);
    // The first tap only starts the sequence; the second and third taps lock the tempo.
    expect(saveTrack).toHaveBeenCalledTimes(2);
    expect(saveYouTubeSource).toHaveBeenCalledTimes(2);
  });

  it('restarts the tap sequence after a pause and clamps fast taps to 180 BPM', async () => {
    const { app } = loadPulseApp();
    addYtTrack(app, false);

    app.clock.now = 0;
    app.run('handleTapTempo()');
    app.clock.now = 500;
    app.run('handleTapTempo()');
    expect(app.run('state.pulseBpm')).toBe(120);

    // More than 2 seconds since the previous tap resets the sequence.
    app.clock.now = 4000;
    app.run('handleTapTempo()');
    expect(app.run('state.pulseBpm')).toBe(120);
    app.clock.now = 4100;
    app.run('handleTapTempo()');
    expect(app.run('state.pulseBpm')).toBe(180);
  });
});
