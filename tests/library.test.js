import { describe, it, expect } from 'vitest';
import { loadApp } from './helpers/app-context.js';

const LIBRARY_SCRIPTS = ['00-platform.js', '01-state-utils.js', '11-render-shared.js'];

describe('formatting helpers', () => {
  const app = loadApp(LIBRARY_SCRIPTS);

  it('formats time and unknown durations', () => {
    expect(app.run('formatTime(0)')).toBe('0:00');
    expect(app.run('formatTime(65.9)')).toBe('1:05');
    expect(app.run('formatTime(-1)')).toBe('0:00');
    expect(app.run('formatTime(NaN)')).toBe('0:00');
    expect(app.run('formatDurationDisplay({ duration: 125, type: "local" })')).toBe('2:05');
    expect(app.run('formatDurationDisplay({ duration: 0, type: "youtube" })')).toBe('--:--');
    expect(app.run('formatDurationDisplay(null)')).toBe('--:--');
  });

  it('builds initials safely from titles', () => {
    expect(app.run('getInitials("midnight city")')).toBe('MC');
    expect(app.run('getInitials("  <b>solo</b>  ")')).toBe('BS');
    expect(app.run('getInitials("")')).toBe('M');
  });
});

describe('sortTracksForLibrary', () => {
  const app = loadApp(LIBRARY_SCRIPTS);
  const tracks = [
    { title: 'Bravo', artist: 'Zed', duration: 100, playCount: 1, lastPlayedAt: 50, addedAt: 30 },
    { title: 'alpha', artist: 'Amy', duration: 300, playCount: 5, lastPlayedAt: 10, addedAt: 10 },
    { title: 'Charlie', artist: 'Amy', duration: 200, playCount: 5, lastPlayedAt: 80, addedAt: 20 },
  ];
  const sortedTitles = (mode) => app.call('sortTracksForLibrary', tracks, mode)
    .then((list) => Array.from(list, (t) => t.title));

  it('sorts by added order by default without mutating input', async () => {
    expect(await sortedTitles('added')).toEqual(['alpha', 'Charlie', 'Bravo']);
    expect(await sortedTitles('unknown')).toEqual(['alpha', 'Charlie', 'Bravo']);
    expect(tracks.map((t) => t.title)).toEqual(['Bravo', 'alpha', 'Charlie']);
  });

  it('sorts by title, artist, duration and play stats', async () => {
    expect(await sortedTitles('title')).toEqual(['alpha', 'Bravo', 'Charlie']);
    expect(await sortedTitles('artist')).toEqual(['alpha', 'Charlie', 'Bravo']);
    expect(await sortedTitles('duration')).toEqual(['alpha', 'Charlie', 'Bravo']);
    expect(await sortedTitles('played')).toEqual(['Charlie', 'alpha', 'Bravo']);
  });
});

describe('track row rendering', () => {
  const app = loadApp(LIBRARY_SCRIPTS);

  it('escapes titles and uses only safe artwork attributes', () => {
    const html = app.run(`renderTrackRowHtml({
      id: 't1',
      type: 'youtube',
      videoId: 'dQw4w9WgXcQ',
      title: '<img src=x onerror=alert(1)>',
      artist: 'A & B',
      thumbnail: 'https://evil.example/a.png',
      duration: 61,
    })`);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('A &amp; B');
    expect(html).toContain('https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg');
    expect(html).not.toContain('evil.example');
    expect(html).not.toMatch(/<img[^>]*\sonerror=/i);
  });
});
