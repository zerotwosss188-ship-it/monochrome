import { describe, it, expect, vi } from 'vitest';
import { loadApp } from './helpers/app-context.js';

const FOCUS_SCRIPTS = ['00-platform.js', '01-state-utils.js', '13b-focus-mode.js'];

function loadFocusApp() {
  return loadApp(FOCUS_SCRIPTS);
}

function attachNativeWindow(app, overrides = {}) {
  const win = {
    isFullscreen: vi.fn(async () => false),
    setFullscreen: vi.fn(async () => {}),
    ...overrides,
  };
  app.sandbox.__TAURI__ = { window: { getCurrentWindow: () => win } };
  return win;
}

describe('Focus Mode fullscreen lifecycle', () => {
  it('enters native fullscreen and restores a previously windowed app on exit', async () => {
    const app = loadFocusApp();
    const win = attachNativeWindow(app);
    const root = app.sandbox.document.documentElement;

    await app.call('enterFocusImmersive');
    expect(root.classList.contains('focus-mode')).toBe(true);
    expect(win.isFullscreen).toHaveBeenCalledTimes(1);
    expect(win.setFullscreen).toHaveBeenCalledWith(true);

    await app.call('exitFocusImmersive');
    expect(root.classList.contains('focus-mode')).toBe(false);
    expect(win.setFullscreen).toHaveBeenLastCalledWith(false);
  });

  it('does not leave fullscreen if the window was already fullscreen before Focus Mode', async () => {
    const app = loadFocusApp();
    const win = attachNativeWindow(app, { isFullscreen: vi.fn(async () => true) });
    const root = app.sandbox.document.documentElement;

    await app.call('enterFocusImmersive');
    expect(root.classList.contains('focus-mode')).toBe(true);
    expect(win.setFullscreen).not.toHaveBeenCalled();

    await app.call('exitFocusImmersive');
    expect(root.classList.contains('focus-mode')).toBe(false);
    expect(win.setFullscreen).not.toHaveBeenCalled();
  });

  it('falls back to the browser Fullscreen API when the native window API is absent', async () => {
    const app = loadFocusApp();
    const root = app.sandbox.document.documentElement;
    const requestFullscreen = vi.fn(async () => {
      app.sandbox.document.fullscreenElement = root;
    });
    const exitFullscreen = vi.fn(async () => {
      app.sandbox.document.fullscreenElement = null;
    });
    root.requestFullscreen = requestFullscreen;
    app.sandbox.document.exitFullscreen = exitFullscreen;
    app.sandbox.document.fullscreenElement = null;

    await app.call('enterFocusImmersive');
    expect(root.classList.contains('focus-mode')).toBe(true);
    expect(requestFullscreen).toHaveBeenCalledTimes(1);

    await app.call('exitFocusImmersive');
    expect(root.classList.contains('focus-mode')).toBe(false);
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it('closes the queue when Focus Mode starts', async () => {
    const app = loadFocusApp();
    attachNativeWindow(app);
    const setQueueOpen = vi.fn();
    app.define('setQueueOpen', setQueueOpen);
    app.run('state.queueOpen = true');

    await app.call('enterFocusImmersive');
    expect(setQueueOpen).toHaveBeenCalledWith(false);
  });
});

describe('leaving Focus Mode', () => {
  it('returns to the previous view and playlist, clearing the focus shell', async () => {
    const app = loadFocusApp();
    const win = attachNativeWindow(app);
    const renderSidebar = vi.fn();
    const renderContent = vi.fn();
    app.define('renderSidebar', renderSidebar);
    app.define('renderContent', renderContent);

    app.run("focusLastNonFocusView = 'playlists'; focusLastNonFocusPlaylistId = 'pl1';");
    await app.call('enterFocusImmersive');
    app.run("state.view = 'focus'; state.currentPlaylistId = null;");

    await app.call('leaveFocusMode');
    expect(app.run('state.view')).toBe('playlists');
    expect(app.run('state.currentPlaylistId')).toBe('pl1');
    expect(app.run('document.documentElement.classList.contains("focus-mode")')).toBe(false);
    expect(renderSidebar).toHaveBeenCalledTimes(1);
    expect(renderContent).toHaveBeenCalledTimes(1);
    expect(win.setFullscreen).toHaveBeenLastCalledWith(false);
  });
});
