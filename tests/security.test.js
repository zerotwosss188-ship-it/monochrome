import { describe, it, expect, vi } from 'vitest';
import { loadApp } from './helpers/app-context.js';

const SECURITY_SCRIPTS = ['00-platform.js', '01-state-utils.js', '05-youtube-url.js'];

describe('output and URL sanitizers', () => {
  it('escapes all HTML-significant characters', () => {
    const app = loadApp(SECURITY_SCRIPTS);
    const payload = '<img src=x onerror="alert(1)">&\'';
    expect(app.run('escapeHtml(' + JSON.stringify(payload) + ')'))
      .toBe('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&amp;&#39;');
    expect(app.run('escapeHtml(null)')).toBe('');
    expect(app.run('escapeHtml(0)')).toBe('0');
  });

  it('accepts only YouTube-shaped ids', () => {
    const app = loadApp(SECURITY_SCRIPTS);
    expect(app.run('isSafeYouTubeId("dQw4w9WgXcQ")')).toBe(true);
    expect(app.run('isSafeYouTubeId("PL123_abc-DEF")')).toBe(true);
    expect(app.run('isSafeYouTubeId("")')).toBe(false);
    expect(app.run('isSafeYouTubeId("abc&format=json")')).toBe(false);
    expect(app.run('isSafeYouTubeId("abc/def")')).toBe(false);
    expect(app.run('isSafeYouTubeId("a".repeat(129))')).toBe(false);
  });

  it('encodes the video id in generated thumbnail URLs', () => {
    const app = loadApp(SECURITY_SCRIPTS);
    expect(app.run('ytThumbUrl("dQw4w9WgXcQ")')).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg');
    expect(app.run(`ytThumbUrl('x" onerror="alert(1)')`))
      .toBe('https://i.ytimg.com/vi/x%22%20onerror%3D%22alert(1)/mqdefault.jpg');
  });

  it('allows only https i.ytimg.com artwork URLs', () => {
    const app = loadApp(SECURITY_SCRIPTS);
    expect(app.run('isSafeArtUrl("https://i.ytimg.com/vi/abc/mqdefault.jpg")')).toBe(true);
    expect(app.run('isSafeArtUrl("http://i.ytimg.com/vi/abc/mqdefault.jpg")')).toBe(false);
    expect(app.run('isSafeArtUrl("https://i.ytimg.com.evil.example/vi/abc.jpg")')).toBe(false);
    expect(app.run('isSafeArtUrl("https://evil.example/vi/abc.jpg")')).toBe(false);
    expect(app.run('isSafeArtUrl("javascript:alert(1)")')).toBe(false);
    expect(app.run('isSafeArtUrl("not a url")')).toBe(false);

    expect(app.run('safeArtUrl("https://evil.example/a.png", "https://i.ytimg.com/vi/ok.jpg")'))
      .toBe('https://i.ytimg.com/vi/ok.jpg');
    expect(app.run('safeArtUrl("https://evil.example/a.png", "https://evil.example/b.png")')).toBe('');
  });

  it('renders artwork with sanitized attributes and no inline handlers', () => {
    const app = loadApp(SECURITY_SCRIPTS);
    const html = app.run(`renderThumbHtml({
      type: 'youtube',
      videoId: 'dQw4w9WgXcQ',
      thumbnail: 'https://evil.example/track.png',
    })`);
    expect(html).toContain('src="https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg"');
    expect(html).toContain('data-thumb-fallback');
    expect(html).not.toContain('onerror=');
    expect(html).not.toContain('evil.example');
  });
});

describe('parseYouTubeUrl allowlist', () => {
  const app = loadApp(SECURITY_SCRIPTS);
  const parse = (url) => JSON.parse(JSON.stringify(app.run(`parseYouTubeUrl(${JSON.stringify(url)})`)));

  it('parses supported YouTube URL forms', () => {
    expect(parse('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual({ type: 'video', videoId: 'dQw4w9WgXcQ' });
    expect(parse('https://youtu.be/dQw4w9WgXcQ?t=42')).toEqual({ type: 'video', videoId: 'dQw4w9WgXcQ' });
    expect(parse('https://m.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual({ type: 'video', videoId: 'dQw4w9WgXcQ' });
    expect(parse('https://music.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual({ type: 'video', videoId: 'dQw4w9WgXcQ' });
    expect(parse('https://www.youtube.com/embed/dQw4w9WgXcQ')).toEqual({ type: 'video', videoId: 'dQw4w9WgXcQ' });
    expect(parse('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')).toEqual({ type: 'video', videoId: 'dQw4w9WgXcQ' });
    expect(parse('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123_abc')).toEqual({ type: 'playlist', playlistId: 'PL123_abc' });
  });

  it('rejects other hosts, schemes and malformed ids', () => {
    expect(parse('https://evil.example/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(parse('https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(parse('https://youtube.com@evil.example/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(parse('javascript:alert(1)')).toBeNull();
    expect(parse('https://www.youtube.com/watch?v=bad%26id')).toBeNull();
    expect(parse(`https://www.youtube.com/watch?v=${'a'.repeat(129)}`)).toBeNull();
    expect(parse('')).toBeNull();
  });
});

describe('metadata lookup', () => {
  it('uses the desktop command for valid ids and never calls it for invalid ones', async () => {
    const invoke = vi.fn().mockResolvedValue({ title: '  Song  ', author: 'Artist' });
    const fetchMock = vi.fn();
    const app = loadApp(SECURITY_SCRIPTS, {
      globals: { __TAURI__: { core: { invoke } }, fetch: fetchMock },
    });

    const video = await app.call('fetchYouTubeMeta', 'dQw4w9WgXcQ');
    expect(JSON.parse(JSON.stringify(video))).toEqual({
      title: 'Song',
      author: 'Artist',
      thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
    });
    expect(invoke).toHaveBeenCalledWith('fetch_youtube_metadata', { kind: 'video', id: 'dQw4w9WgXcQ' });
    expect(fetchMock).not.toHaveBeenCalled();

    invoke.mockClear();
    await expect(app.call('fetchYouTubeMeta', 'bad&id')).resolves.toBeNull();
    await expect(app.call('fetchYouTubePlaylistMeta', 'bad/id')).resolves.toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('keeps the browser fallback working when Tauri is absent', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ title: 'Playlist title', author_name: 'Channel' }),
    });
    const app = loadApp(SECURITY_SCRIPTS, { globals: { fetch: fetchMock } });

    const playlist = await app.call('fetchYouTubePlaylistMeta', 'PL123_abc');
    expect(JSON.parse(JSON.stringify(playlist))).toEqual({ title: 'Playlist title', author: 'Channel' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = fetchMock.mock.calls[0][0];
    expect(url.startsWith('https://www.youtube.com/oembed?url=')).toBe(true);
    expect(url).toContain(encodeURIComponent('https://www.youtube.com/playlist?list=PL123_abc'));
  });

  it('returns null on failed browser metadata requests', async () => {
    const app = loadApp(SECURITY_SCRIPTS, {
      globals: { fetch: vi.fn().mockRejectedValue(new Error('offline')) },
    });
    await expect(app.call('fetchYouTubeMeta', 'dQw4w9WgXcQ')).resolves.toBeNull();
    await expect(app.call('fetchYouTubePlaylistMeta', 'PL123_abc')).resolves.toBeNull();
  });
});
