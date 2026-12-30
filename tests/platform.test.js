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

  it('routes the three allowlisted commands to the Tauri invoke bridge', async () => {
    const invoke = vi.fn().mockResolvedValue({ ok: true });
    const app = loadApp(['00-platform.js'], {
      globals: { __TAURI__: { core: { invoke } } },
    });

    expect(app.run('MonochromeNative.isDesktop()')).toBe(true);

    await app.call('MonochromeNative.saveTextFile', 'backup.json', '{"a":1}');
    await app.call('MonochromeNative.exportAudioFiles', [{ name: 'a.mp3', dataBase64: 'AA==' }]);
    await app.call('MonochromeNative.fetchYouTubeMetadata', 'video', 'dQw4w9WgXcQ');

    expect(invoke.mock.calls).toEqual([
      ['save_text_file', { suggestedName: 'backup.json', contents: '{"a":1}' }],
      ['export_audio_files', { files: [{ name: 'a.mp3', dataBase64: 'AA==' }] }],
      ['fetch_youtube_metadata', { kind: 'video', id: 'dQw4w9WgXcQ' }],
    ]);
  });
});
