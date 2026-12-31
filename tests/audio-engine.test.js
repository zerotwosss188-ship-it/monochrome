import { describe, it, expect } from 'vitest';
import { loadApp } from './helpers/app-context.js';

class FakeNode {
  constructor() {
    this.outputs = new Set();
  }
  connect(dest) {
    this.outputs.add(dest);
    return dest;
  }
  disconnect(dest) {
    if (dest === undefined) {
      this.outputs.clear();
      return;
    }
    if (!this.outputs.has(dest)) throw new Error('not connected');
    this.outputs.delete(dest);
  }
}

class FakeAudio {
  constructor() {
    this.listeners = {};
    this.src = '';
    this.currentTime = 0;
    this.duration = 120;
    this.paused = true;
    this.ended = false;
    this.volume = 1;
    this.muted = false;
    this.loadCount = 0;
  }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  pause() {
    this.paused = true;
  }
  async play() {
    this.paused = false;
  }
  removeAttribute(name) {
    if (name === 'src') this.src = '';
  }
  load() {
    this.loadCount += 1;
  }
}

class FakeAudioContext {
  static instances = [];

  constructor() {
    FakeAudioContext.instances.push(this);
    this.sampleRate = 48000;
    this.state = 'running';
    this.destination = new FakeNode();
    this.source = null;
    this.media = null;
    this.analysers = [];
    this.filters = [];
  }
  createMediaElementSource(media) {
    this.media = media;
    this.source = new FakeNode();
    return this.source;
  }
  createAnalyser() {
    const node = new FakeNode();
    node.fftSize = 0;
    node.smoothingTimeConstant = 0;
    this.analysers.push(node);
    return node;
  }
  createBiquadFilter() {
    const node = new FakeNode();
    node.type = '';
    node.frequency = { value: 0 };
    node.Q = { value: 0 };
    node.gain = { value: 0 };
    this.filters.push(node);
    return node;
  }
  resume() {
    this.state = 'running';
    return Promise.resolve();
  }
  close() {
    this.state = 'closed';
    return Promise.resolve();
  }
}

function loadEngine() {
  FakeAudioContext.instances = [];
  const audios = [];
  class TrackingAudio extends FakeAudio {
    constructor() {
      super();
      audios.push(this);
    }
  }
  const objectUrls = { created: 0, revoked: [] };
  const FakeURL = {
    createObjectURL() {
      objectUrls.created += 1;
      return 'blob:test-' + objectUrls.created;
    },
    revokeObjectURL(url) {
      objectUrls.revoked.push(url);
    },
  };
  const app = loadApp(['00-platform.js', '01-state-utils.js', '03-local-engine.js'], {
    globals: { Audio: TrackingAudio, AudioContext: FakeAudioContext, URL: FakeURL },
  });
  return {
    app,
    ctx: () => FakeAudioContext.instances[FakeAudioContext.instances.length - 1],
    audios,
    objectUrls,
  };
}

const SNAPSHOT = `({
  source: LocalEngine.source,
  ctx: LocalEngine.audioCtx,
  analyser: LocalEngine.analyser,
  pulse: LocalEngine.pulseAnalyser,
  eq0: LocalEngine.eqFilters[0],
  eqLast: LocalEngine.eqFilters[4],
  dest: LocalEngine.audioCtx.destination,
  bypassed: LocalEngine._eqBypassed,
  analysisConnected: LocalEngine._analysisConnected,
})`;

function snapshot(app) {
  const s = app.run(SNAPSHOT);
  return {
    sourceToDest: s.source.outputs.has(s.dest),
    sourceToEq: s.source.outputs.has(s.eq0),
    sourceToAnalyser: s.source.outputs.has(s.analyser),
    sourceToPulse: s.source.outputs.has(s.pulse),
    eqLastToDest: s.eqLast.outputs.has(s.dest),
    bypassed: s.bypassed,
    analysisConnected: s.analysisConnected,
  };
}

describe('LocalEngine audio graph', () => {
  it('bypasses the flat EQ, uses the EQ chain when bands are set, and can return to bypass', () => {
    const { app } = loadEngine();
    app.run('LocalEngine.init(); LocalEngine.ensureAudioContext();');

    expect(snapshot(app)).toMatchObject({
      sourceToDest: true,
      sourceToEq: false,
      eqLastToDest: true,
      bypassed: true,
    });

    app.run('state.eqBands = [3, 2, 1, -1, -2]; LocalEngine.applyEq();');
    expect(snapshot(app)).toMatchObject({
      sourceToDest: false,
      sourceToEq: true,
      eqLastToDest: true,
      bypassed: false,
    });
    expect(app.run('LocalEngine.eqFilters.map((f) => f.gain.value)')).toEqual([3, 2, 1, -1, -2]);

    app.run('state.eqBands = [0, 0, 0, 0, 0]; LocalEngine.applyEq();');
    expect(snapshot(app)).toMatchObject({
      sourceToDest: true,
      sourceToEq: false,
      bypassed: true,
    });
    expect(app.run('LocalEngine.eqFilters.map((f) => f.gain.value)')).toEqual([0, 0, 0, 0, 0]);
  });

  it('disconnects analysers in the background without stopping audio output', () => {
    const { app } = loadEngine();
    app.run('LocalEngine.init(); LocalEngine.ensureAudioContext();');

    expect(snapshot(app)).toMatchObject({
      sourceToDest: true,
      sourceToAnalyser: true,
      sourceToPulse: true,
      analysisConnected: true,
    });

    app.run('LocalEngine.setAnalysisEnabled(false)');
    expect(snapshot(app)).toMatchObject({
      sourceToDest: true,
      sourceToAnalyser: false,
      sourceToPulse: false,
      analysisConnected: false,
    });
    expect(app.run('LocalEngine.audioCtx.state')).toBe('running');

    app.run('LocalEngine.setAnalysisEnabled(true)');
    expect(snapshot(app)).toMatchObject({
      sourceToDest: true,
      sourceToAnalyser: true,
      sourceToPulse: true,
      analysisConnected: true,
    });
  });

  it('respects the background state when the audio context is created later', () => {
    const { app } = loadEngine();
    app.run(`
      state.eqBands = [-2, 0, 4, 3, 1];
      LocalEngine.setAnalysisEnabled(false);
      LocalEngine.init();
      LocalEngine.ensureAudioContext();
    `);

    expect(snapshot(app)).toMatchObject({
      sourceToDest: false,
      sourceToEq: true,
      sourceToAnalyser: false,
      sourceToPulse: false,
      analysisConnected: false,
      bypassed: false,
    });
    expect(app.run('LocalEngine.eqFilters.map((f) => f.gain.value)')).toEqual([-2, 0, 4, 3, 1]);
  });

  it('stays lazy on init and applies the saved volume and mute state on first play', async () => {
    const { app, audios } = loadEngine();
    app.run('state.volume = 0.35; state.muted = true; LocalEngine.init();');

    expect(audios).toHaveLength(0);
    expect(app.run('LocalEngine.isReleased()')).toBe(true);
    expect(app.run('[LocalEngine.volume, LocalEngine.muted]')).toEqual([0.35, true]);

    await app.call('LocalEngine.play', { id: 't1', blob: new Blob(['x']) }, 0);
    expect(audios).toHaveLength(1);
    expect(audios[0].volume).toBeCloseTo(0.35);
    expect(audios[0].muted).toBe(true);
  });

  it('releases the audio graph on pause while preserving position and duration', async () => {
    const { app, audios, objectUrls } = loadEngine();
    app.run('LocalEngine.init();');
    const firstCtx = app.run('LocalEngine.ensureAudioContext(); LocalEngine.audioCtx');
    const firstAudio = audios[0];

    await app.call('LocalEngine.play', { id: 't1', blob: new Blob(['x']) }, 0);
    firstAudio.currentTime = 37.5;
    firstAudio.duration = 180;
    app.run('LocalEngine.release();');

    expect(app.run('LocalEngine.audio')).toBeNull();
    expect(app.run('LocalEngine.audioCtx')).toBeNull();
    expect(app.run('LocalEngine.source')).toBeNull();
    expect(app.run('LocalEngine.analyser')).toBeNull();
    expect(app.run('LocalEngine.pulseAnalyser')).toBeNull();
    expect(app.run('LocalEngine.eqFilters')).toBeNull();
    expect(app.run('LocalEngine.isReleased()')).toBe(true);
    expect(firstAudio.paused).toBe(true);
    expect(firstAudio.src).toBe('');
    expect(firstAudio.loadCount).toBe(1);
    expect(firstCtx.state).toBe('closed');
    expect(objectUrls.revoked).toEqual(['blob:test-1']);

    expect(app.run('LocalEngine.getTime()')).toBe(37.5);
    expect(app.run('LocalEngine.getDuration()')).toBe(180);
    app.run('LocalEngine.seek(42);');
    expect(app.run('LocalEngine.getTime()')).toBe(42);
    app.run('LocalEngine.seek(999);');
    expect(app.run('LocalEngine.getTime()')).toBe(180);
    app.run('LocalEngine.seek(-5);');
    expect(app.run('LocalEngine.getTime()')).toBe(0);
  });

  it('rebuilds the media element and audio context when play resumes after release', async () => {
    FakeAudioContext.instances = [];
    const { app, audios, objectUrls } = loadEngine();
    app.run('state.volume = 0.4; state.muted = true; state.playbackRate = 1.5; LocalEngine.init();');
    const track = { id: 't1', blob: new Blob(['x']) };
    await app.call('LocalEngine.play', track, 0);
    expect(audios).toHaveLength(1);
    expect(FakeAudioContext.instances).toHaveLength(1);

    app.run('LocalEngine.release(); LocalEngine.setVolume(0.65); LocalEngine.setMuted(false);');
    expect(app.run('LocalEngine.audio')).toBeNull();

    await app.call('LocalEngine.play', track, 50);
    expect(audios).toHaveLength(2);
    expect(FakeAudioContext.instances).toHaveLength(2);
    expect(app.run('LocalEngine.audio')).toBe(audios[1]);
    expect(app.run('LocalEngine.audioCtx')).toBe(FakeAudioContext.instances[1]);
    expect(app.run('LocalEngine.isReleased()')).toBe(false);
    expect(audios[1].src).toBe('blob:test-2');
    expect(objectUrls.revoked).toEqual(['blob:test-1']);
    expect(audios[1].volume).toBeCloseTo(0.65);
    expect(audios[1].muted).toBe(false);
    expect(audios[1].playbackRate).toBe(1.5);
    expect(audios[1].paused).toBe(false);

    // The pending start position is applied once metadata is available.
    app.define('onTimeUpdate', () => {});
    audios[1].duration = 200;
    audios[1].listeners.loadedmetadata.forEach((fn) => fn());
    expect(audios[1].currentTime).toBe(50);
    expect(app.run('LocalEngine.getTime()')).toBe(50);
    expect(app.run('LocalEngine.getDuration()')).toBe(200);
  });
});
