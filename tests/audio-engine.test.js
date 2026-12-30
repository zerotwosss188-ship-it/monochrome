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
}

function loadEngine() {
  FakeAudioContext.instances = [];
  const app = loadApp(['00-platform.js', '01-state-utils.js', '03-local-engine.js'], {
    globals: { Audio: FakeAudio, AudioContext: FakeAudioContext },
  });
  return { app, ctx: () => FakeAudioContext.instances[0] };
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
});
