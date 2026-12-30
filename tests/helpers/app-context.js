import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const SCRIPT_DIR = fileURLToPath(new URL('../../src/js/', import.meta.url));

function makeClassList() {
  const classes = new Set();
  return {
    add: (...names) => names.forEach((name) => classes.add(name)),
    remove: (...names) => names.forEach((name) => classes.delete(name)),
    toggle(name, force) {
      const on = force === undefined ? !classes.has(name) : !!force;
      if (on) classes.add(name);
      else classes.delete(name);
      return on;
    },
    contains: (name) => classes.has(name),
  };
}

function makeStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: (key) => { data.delete(key); },
    clear: () => { data.clear(); },
  };
}

/**
 * Loads the browser's classic scripts into a fresh VM context so tests exercise
 * the same shared global lexical scope the app uses in the WebView.
 */
export function loadApp(scripts, options = {}) {
  const clock = { now: 1000 };
  let rafId = 0;

  const base = {
    console: { log() {}, warn() {}, error() {}, info() {} },
    URL,
    URLSearchParams,
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance: { now: () => clock.now },
    localStorage: makeStorage(),
    requestAnimationFrame: () => ++rafId,
    cancelAnimationFrame: () => {},
    fetch: () => Promise.reject(new Error('Unexpected fetch in test')),
    document: {
      hidden: false,
      documentElement: { classList: makeClassList(), style: { setProperty() {} } },
      body: { appendChild() {}, removeChild() {} },
      querySelectorAll: () => [],
      querySelector: () => null,
      getElementById: () => null,
      createElement: () => ({
        style: {},
        classList: makeClassList(),
        appendChild() {},
        remove() {},
        addEventListener() {},
      }),
      addEventListener() {},
    },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  };

  const sandbox = { ...base, ...(options.globals || {}) };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.__clock = clock;
  const context = vm.createContext(sandbox);

  for (const script of scripts) {
    const code = readFileSync(SCRIPT_DIR + script, 'utf8');
    vm.runInContext(code, context, { filename: script });
  }

  return {
    sandbox,
    clock,
    /** Evaluate an expression or snippet in the shared script scope. */
    run(code) {
      return vm.runInContext(code, context, { filename: 'test-snippet.js' });
    },
    /** Invoke a function declared by the loaded scripts; always returns a Promise. */
    call(name, ...args) {
      sandbox.__args = args;
      return vm.runInContext(`Promise.resolve(${name}(...__args))`, context, { filename: 'test-call.js' });
    },
    /** Replace a global function/property with a stub or spy. */
    define(name, value) {
      sandbox[name] = value;
    },
  };
}
