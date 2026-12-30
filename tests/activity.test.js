import { describe, it, expect, vi } from 'vitest';
import { loadApp } from './helpers/app-context.js';

function makeClassList() {
  const classes = new Set();
  return {
    add: (...names) => names.forEach((n) => classes.add(n)),
    remove: (...names) => names.forEach((n) => classes.delete(n)),
    toggle(name, force) {
      const on = force === undefined ? !classes.has(name) : !!force;
      if (on) classes.add(name);
      else classes.delete(name);
      return on;
    },
    contains: (name) => classes.has(name),
  };
}

function makeScheduler(start = 100000) {
  let now = start;
  let nextId = 1;
  const tasks = new Map();
  const setTimeoutMock = (fn, delay) => {
    const id = nextId++;
    tasks.set(id, { fn, at: now + Math.max(0, delay || 0), interval: 0 });
    return id;
  };
  const setIntervalMock = (fn, delay) => {
    const id = nextId++;
    const step = Math.max(1, delay || 0);
    tasks.set(id, { fn, at: now + step, interval: step });
    return id;
  };
  const clearMock = (id) => { tasks.delete(id); };
  function advance(ms) {
    const target = now + ms;
    for (;;) {
      let next = null;
      for (const [id, t] of tasks) {
        if (t.at <= target && (!next || t.at < next.t.at)) next = { id, t };
      }
      if (!next) break;
      now = next.t.at;
      if (next.t.interval) next.t.at = now + next.t.interval;
      else tasks.delete(next.id);
      next.t.fn();
    }
    now = target;
  }
  return {
    now: () => now,
    advance,
    tasks,
    setTimeout: setTimeoutMock,
    clearTimeout: clearMock,
    setInterval: setIntervalMock,
    clearInterval: clearMock,
  };
}

describe('AppActivity foreground tracking', () => {
  it('toggles html.app-inactive on blur/focus and visibility changes', () => {
    const winHandlers = {};
    const docHandlers = {};
    const docEl = { classList: makeClassList(), style: { setProperty() {} } };
    const app = loadApp(['00-platform.js', '01-state-utils.js'], {
      globals: {
        addEventListener: (type, fn) => { (winHandlers[type] ||= []).push(fn); },
        document: {
          hidden: false,
          visibilityState: 'visible',
          hasFocus: () => true,
          documentElement: docEl,
          addEventListener: (type, fn) => { (docHandlers[type] ||= []).push(fn); },
          querySelectorAll: () => [],
          getElementById: () => null,
        },
      },
    });
    const onChange = vi.fn();
    app.define('__onChange', onChange);
    app.run('AppActivity.init(__onChange)');
    expect(app.run('AppActivity.isForeground()')).toBe(true);
    expect(docEl.classList.contains('app-inactive')).toBe(false);

    winHandlers.blur.forEach((fn) => fn());
    expect(app.run('AppActivity.isForeground()')).toBe(false);
    expect(docEl.classList.contains('app-inactive')).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith(false);

    winHandlers.focus.forEach((fn) => fn());
    expect(app.run('AppActivity.isForeground()')).toBe(true);
    expect(docEl.classList.contains('app-inactive')).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith(true);

    // Hidden while focused still counts as background.
    app.sandbox.document.hidden = true;
    docHandlers.visibilitychange.forEach((fn) => fn());
    expect(app.run('AppActivity.isForeground()')).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith(false);
  });
});

describe('AppActivity native focus bridge', () => {
  function setup(initialFocus) {
    const winHandlers = {};
    const docHandlers = {};
    const docEl = { classList: makeClassList(), style: { setProperty() {} } };
    const globals = {
      addEventListener: (type, fn) => { (winHandlers[type] ||= []).push(fn); },
      document: {
        hidden: false,
        visibilityState: 'visible',
        hasFocus: () => true,
        documentElement: docEl,
        addEventListener: (type, fn) => { (docHandlers[type] ||= []).push(fn); },
        querySelectorAll: () => [],
        getElementById: () => null,
      },
    };
    if (typeof initialFocus === 'boolean') globals.__MONOCHROME_NATIVE_FOCUS__ = initialFocus;
    const app = loadApp(['00-platform.js', '01-state-utils.js'], { globals });
    const onChange = vi.fn();
    app.define('__onChange', onChange);
    app.run('AppActivity.init(__onChange)');
    return { app, onChange, winHandlers, docHandlers, docEl };
  }

  it('trusts native focus events over stale document.hasFocus()', () => {
    const { app, onChange, winHandlers, docEl } = setup();
    expect(app.run('AppActivity.isForeground()')).toBe(true);

    // App launched unfocused: WebView2 still reports document.hasFocus() === true,
    // but the Rust shell reports the real OS focus state.
    winHandlers['monochrome-focus'].forEach((fn) => fn({ detail: false }));
    expect(app.run('AppActivity.isForeground()')).toBe(false);
    expect(docEl.classList.contains('app-inactive')).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith(false);

    // DOM focus/blur no longer override the native signal once it has arrived.
    winHandlers.focus.forEach((fn) => fn());
    expect(app.run('AppActivity.isForeground()')).toBe(false);
    winHandlers['monochrome-focus'].forEach((fn) => fn({ detail: true }));
    expect(app.run('AppActivity.isForeground()')).toBe(true);
    winHandlers.blur.forEach((fn) => fn());
    expect(app.run('AppActivity.isForeground()')).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith(true);
  });

  it('uses the native focus property when the signal arrived before init', () => {
    const { app, onChange } = setup(false);
    expect(app.run('AppActivity.isForeground()')).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('YouTubeEngine lifecycle', () => {
  it('unload destroys the player, bumps the session and keeps the engine lazy', () => {
    const app = loadApp(['00-platform.js', '01-state-utils.js', '04-youtube-engine.js']);
    app.run(`
      const destroyed = [];
      YouTubeEngine.player = { destroy() { destroyed.push('player'); } };
      YouTubeEngine.ready = true;
      YouTubeEngine.session = 3;
      YouTubeEngine.unload();
    `);
    expect(app.run('YouTubeEngine.player')).toBeNull();
    expect(app.run('YouTubeEngine.ready')).toBe(false);
    expect(app.run('YouTubeEngine.session')).toBe(4);
    expect(app.run('destroyed')).toEqual(['player']);
    // Nothing creates a player until ensurePlayer()/play() is called.
    expect(app.run('YouTubeEngine.player')).toBeNull();
  });
});

describe('sleep timer scheduling', () => {
  it('uses a deadline timeout, only ticks during the fade, then pauses playback', () => {
    const sched = makeScheduler();
    const app = loadApp(['00-platform.js', '01-state-utils.js', '09-progress-media.js'], {
      globals: {
        Date: { now: () => sched.now() },
        setTimeout: sched.setTimeout,
        clearTimeout: sched.clearTimeout,
        setInterval: sched.setInterval,
        clearInterval: sched.clearInterval,
      },
    });
    const syncOutputVolume = vi.fn();
    const pausePlayback = vi.fn();
    app.define('syncOutputVolume', syncOutputVolume);
    app.define('pausePlayback', pausePlayback);
    app.run('state.isPlaying = true');

    app.run("startSleepTimer('minutes', 1)");
    // Pre-fade: one pending UI timeout, no 250 ms interval.
    expect(sched.tasks.size).toBe(1);
    const first = sched.tasks.values().next().value;
    expect(first.interval).toBe(0);
    expect(first.at).toBe(sched.now() + 1000);

    sched.advance(49000);
    expect(pausePlayback).not.toHaveBeenCalled();
    expect(sched.tasks.size).toBe(1);
    expect(sched.tasks.values().next().value.at).toBe(sched.now() + 1000);

    // Reaching the fade window switches to 250 ms volume ticks.
    sched.advance(1000);
    expect(syncOutputVolume.mock.calls.length).toBeGreaterThan(0);
    expect(sched.tasks.size).toBe(1);
    expect(sched.tasks.values().next().value.interval).toBe(250);

    const callsBeforeEnd = syncOutputVolume.mock.calls.length;
    sched.advance(10000);
    expect(pausePlayback).toHaveBeenCalledTimes(1);
    expect(syncOutputVolume.mock.calls.length).toBeGreaterThan(callsBeforeEnd);
    expect(app.run('state.sleepTimer')).toBeNull();
    expect(sched.tasks.size).toBe(0);

    // Fade scale ramps down to silence just before the deadline.
    app.run(`
      state.sleepTimer = { mode: 'minutes', endsAt: ${sched.now()} + 2500, totalMs: 60000, fadeMs: 10000 };
    `);
    expect(app.run('getSleepFadeScale()')).toBeCloseTo(0.25, 5);
  });
});
