import { describe, it, expect, vi } from 'vitest';
import { loadApp } from './helpers/app-context.js';

const LIBRARY_SCRIPTS = ['00-platform.js', '01-state-utils.js', '11-render-shared.js'];
const OPS_SCRIPTS = ['00-platform.js', '01-state-utils.js', '07-library-ops.js'];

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

  it('pluralizes counts', () => {
    expect(app.run('countLabel(0, "track")')).toBe('0 tracks');
    expect(app.run('countLabel(1, "track")')).toBe('1 track');
    expect(app.run('countLabel(2, "track")')).toBe('2 tracks');
    expect(app.run('countLabel(1, "local track entry", "local track entries")')).toBe('1 local track entry');
    expect(app.run('countLabel(3, "local track entry", "local track entries")')).toBe('3 local track entries');
    expect(app.run('countLabel(NaN, "playlist")')).toBe('0 playlists');
  });
});

describe('library track filtering', () => {
  const app = loadApp(LIBRARY_SCRIPTS);

  it('lists local files and standalone videos, excluding YouTube playlist tracks', () => {
    app.run(`
      state.tracks.set('loc1', { id: 'loc1', type: 'local', title: 'Local', addedAt: 1 });
      state.tracks.set('yt_solo', { id: 'yt_solo', type: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'Solo', youtubeSourceId: null, addedAt: 2 });
      state.tracks.set('yt_pl', { id: 'yt_pl', type: 'youtube', videoId: 'ok_id-2', title: 'Playlist track', youtubeSourceId: 'yts_PL1', addedAt: 3 });
    `);
    expect(Array.from(app.run('getLibraryTracks().map((t) => t.id)'))).toEqual(['loc1', 'yt_solo']);
    expect(app.run('isLibraryTrack(state.tracks.get("loc1"))')).toBe(true);
    expect(app.run('isLibraryTrack(state.tracks.get("yt_solo"))')).toBe(true);
    expect(app.run('isLibraryTrack(state.tracks.get("yt_pl"))')).toBe(false);
    expect(app.run('isLibraryTrack(null)')).toBe(false);
    expect(Array.from(app.run('getYouTubeTracks().map((t) => t.id)'))).toEqual(['yt_solo', 'yt_pl']);
  });
});

describe('Continue Listening live sync', () => {
  function setup() {
    const app = loadApp(LIBRARY_SCRIPTS);
    app.run(`
      var metaEl = { textContent: '' };
      var barEl = { style: { width: '' } };
      var cardEl = {
        dataset: { continueId: 't1' },
        querySelector(sel) {
          if (sel === '.continue-meta') return metaEl;
          if (sel === '.continue-progress i') return barEl;
          return null;
        },
      };
      var continueBox = {
        querySelectorAll(sel) { return sel === '[data-continue-id]' ? [cardEl] : []; },
      };
      document.getElementById = function (id) { return id === 'continueSection' ? continueBox : null; };
    `);
    return app;
  }

  it('updates only the matching card meta and progress bar', () => {
    const app = setup();
    app.run('updateContinueCardProgress({ id: "t1" }, 75, 200)');
    expect(app.run('metaEl.textContent')).toBe('1:15 / 3:20');
    expect(app.run('barEl.style.width')).toBe('38%');

    app.run('updateContinueCardProgress({ id: "other" }, 10, 100)');
    expect(app.run('metaEl.textContent')).toBe('1:15 / 3:20');

    app.run('updateContinueCardProgress({ id: "t1" }, 5, 0)');
    expect(app.run('metaEl.textContent')).toBe('0:05');
    expect(app.run('barEl.style.width')).toBe('4%');

    app.run('updateContinueCardProgress(null, 5, 10)');
    expect(app.run('metaEl.textContent')).toBe('0:05');
  });

  it('syncs the card from playback only while a track is playing', () => {
    const app = setup();
    app.define('getCurrentTrack', () => ({ id: 't1' }));
    app.define('getPlaybackPosition', () => ({ time: 40, dur: 120 }));

    app.run('state.activeEngine = "local"; state.isPlaying = false; syncContinueCardToPlayback();');
    expect(app.run('metaEl.textContent')).toBe('');

    app.run('state.isPlaying = true; syncContinueCardToPlayback();');
    expect(app.run('metaEl.textContent')).toBe('0:40 / 2:00');
    expect(app.run('barEl.style.width')).toBe('33%');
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

describe('YouTube playlist ownership cleanup', () => {
  function loadOpsApp() {
    const app = loadApp(OPS_SCRIPTS);
    const spies = {
      savePlaylist: vi.fn(async () => {}),
      saveTrack: vi.fn(async () => {}),
      idbDelete: vi.fn(async () => {}),
    };
    app.define('savePlaylist', spies.savePlaylist);
    app.define('saveTrack', spies.saveTrack);
    app.define('idbDelete', spies.idbDelete);
    return { app, spies };
  }

  it('detaches tracks whose playlist source no longer exists', async () => {
    const { app, spies } = loadOpsApp();
    app.run(`
      state.youtubeSources.set('src1', { id: 'src1', title: 'Mix', videoIds: ['dQw4w9WgXcQ'] });
      state.tracks.set('yt_orphan', { id: 'yt_orphan', type: 'youtube', videoId: 'ok_id-2', youtubeSourceId: 'missing', youtubePlaylistId: 'PL_x', youtubePlaylistIndex: 2 });
      state.tracks.set('yt_ok', { id: 'yt_ok', type: 'youtube', videoId: 'dQw4w9WgXcQ', youtubeSourceId: 'src1', youtubePlaylistId: 'PL_ok', youtubePlaylistIndex: 0 });
      state.tracks.set('loc1', { id: 'loc1', type: 'local', title: 'Local' });
    `);

    await app.call('detachOrphanedYouTubeTracks');

    const orphan = app.run('state.tracks.get("yt_orphan")');
    expect(orphan.youtubeSourceId).toBeNull();
    expect(orphan.youtubePlaylistId).toBeNull();
    expect(orphan.youtubePlaylistIndex).toBeNull();
    expect(app.run('state.tracks.get("yt_ok").youtubeSourceId')).toBe('src1');
    expect(spies.saveTrack.mock.calls.map((c) => c[0].id)).toEqual(['yt_orphan']);
  });

  it('deletes untouched mirror playlists, keeps user-added tracks, and detaches orphans', async () => {
    const { app, spies } = loadOpsApp();
    app.run(`
      state.tracks.set('yt_a', { id: 'yt_a', type: 'youtube', videoId: 'dQw4w9WgXcQ', youtubeSourceId: 'src1' });
      state.tracks.set('yt_b', { id: 'yt_b', type: 'youtube', videoId: 'ok_id-2', youtubeSourceId: 'src1' });
      state.tracks.set('loc1', { id: 'loc1', type: 'local', title: 'Local' });
      state.youtubeSources.set('src1', { id: 'src1', title: 'Mix', videoIds: ['dQw4w9WgXcQ', 'ok_id-2'] });
      state.playlists.set('pl_mirror', { id: 'pl_mirror', name: 'Mirror', trackIds: ['yt_a', 'yt_b'], youtubeSourceId: 'src1' });
      state.playlists.set('pl_extra', { id: 'pl_extra', name: 'Extra', trackIds: ['yt_a', 'loc1'], youtubeSourceId: 'src1' });
      state.playlists.set('pl_gone', { id: 'pl_gone', name: 'Gone', trackIds: ['yt_a', 'missing'], youtubeSourceId: 'src1' });
      state.playlists.set('pl_orphan', { id: 'pl_orphan', name: 'Orphan', trackIds: ['yt_a'], youtubeSourceId: 'missing' });
      state.playlists.set('pl_normal', { id: 'pl_normal', name: 'Normal', trackIds: ['loc1'] });
    `);

    await app.call('pruneLegacyLinkedPlaylists');

    expect(Array.from(app.run('Array.from(state.playlists.keys())'))).toEqual(['pl_extra', 'pl_orphan', 'pl_normal']);

    const extra = app.run('state.playlists.get("pl_extra")');
    expect(Array.from(extra.trackIds)).toEqual(['loc1']);
    expect(extra.youtubeSourceId).toBeUndefined();
    const orphan = app.run('state.playlists.get("pl_orphan")');
    expect(Array.from(orphan.trackIds)).toEqual(['yt_a']);
    expect(orphan.youtubeSourceId).toBeUndefined();
    const normal = app.run('state.playlists.get("pl_normal")');
    expect(Array.from(normal.trackIds)).toEqual(['loc1']);
    expect(normal.youtubeSourceId).toBeUndefined();

    expect(spies.savePlaylist.mock.calls.map((c) => c[0].id)).toEqual(['pl_extra', 'pl_orphan']);
    expect(spies.idbDelete.mock.calls.map((c) => c[2])).toEqual(['pl_mirror', 'pl_gone']);
  });

  it('removes source tracks from normal playlists and undo restores them', async () => {
    const { app, spies } = loadOpsApp();
    const ui = {
      pausePlayback: vi.fn(),
      pruneQueueForRemovedTracks: vi.fn(),
      renderSidebar: vi.fn(),
      renderContent: vi.fn(),
      renderQueue: vi.fn(),
      updatePlayerUI: vi.fn(),
      saveTrack: vi.fn(async () => {}),
      saveYouTubeSource: vi.fn(async () => {}),
      toast: vi.fn(),
    };
    Object.entries(ui).forEach(([name, fn]) => app.define(name, fn));
    app.run(`
      state.tracks.set('yt_a', { id: 'yt_a', type: 'youtube', videoId: 'dQw4w9WgXcQ', youtubeSourceId: 'src1' });
      state.tracks.set('loc1', { id: 'loc1', type: 'local', title: 'Local' });
      state.youtubeSources.set('src1', { id: 'src1', title: 'Mix', videoIds: ['dQw4w9WgXcQ'] });
      state.playlists.set('pl1', { id: 'pl1', name: 'Mixed', trackIds: ['yt_a', 'loc1'] });
    `);

    await app.call('removeYouTubeSource', 'src1');

    expect(app.run('state.youtubeSources.has("src1")')).toBe(false);
    expect(app.run('state.tracks.has("yt_a")')).toBe(false);
    expect(Array.from(app.run('state.playlists.get("pl1").trackIds'))).toEqual(['loc1']);
    expect(ui.pruneQueueForRemovedTracks).toHaveBeenCalledTimes(1);
    expect(ui.toast.mock.calls[0][0]).toBe('Removed YouTube playlist (1 track)');
    expect(spies.savePlaylist).toHaveBeenCalledTimes(1);

    await ui.toast.mock.calls[0][2].onAction();

    expect(app.run('state.youtubeSources.has("src1")')).toBe(true);
    expect(app.run('state.tracks.has("yt_a")')).toBe(true);
    expect(Array.from(app.run('state.playlists.get("pl1").trackIds'))).toEqual(['yt_a', 'loc1']);
    expect(ui.saveYouTubeSource).toHaveBeenCalledTimes(1);
    expect(ui.saveTrack).toHaveBeenCalledTimes(1);
  });
});

describe('YouTube playlist import rollback', () => {
  it('reverts singles attached to the playlist when a later track fails to save', async () => {
    const app = loadApp(['00-platform.js', '01-state-utils.js', '06-imports.js']);
    let saveCalls = 0;
    const spies = {
      saveTrack: vi.fn(async () => {
        saveCalls++;
        if (saveCalls === 2) throw new Error('disk full');
      }),
      saveYouTubeSource: vi.fn(async () => {}),
      idbDelete: vi.fn(async () => {}),
      toast: vi.fn(),
      renderContent: vi.fn(),
      renderSidebar: vi.fn(),
      showYouTubeSource: vi.fn(),
    };
    Object.entries(spies).forEach(([name, fn]) => app.define(name, fn));
    app.define('parseYouTubeUrl', () => ({ type: 'playlist', playlistId: 'PL_test' }));
    app.define('fetchPlaylistVideoIds', async () => ['abc12345678', 'def12345678']);
    app.define('fetchYouTubePlaylistMeta', async () => ({ title: 'Test Mix' }));
    app.define('fetchPlaylistTitlesInBackground', () => {});
    app.run(`
      state.tracks.set('yt_abc12345678', {
        id: 'yt_abc12345678', type: 'youtube', videoId: 'abc12345678', title: 'Single',
        youtubeSourceId: null, youtubePlaylistId: null, youtubePlaylistIndex: null,
      });
    `);

    await app.call('addYouTubeSource', 'https://www.youtube.com/playlist?list=PL_test');

    const single = app.run('state.tracks.get("yt_abc12345678")');
    expect(single.youtubeSourceId).toBeNull();
    expect(single.youtubePlaylistId).toBeNull();
    expect(single.youtubePlaylistIndex).toBeNull();
    expect(app.run('state.tracks.has("yt_def12345678")')).toBe(false);
    expect(app.run('state.youtubeSources.has("yts_PL_test")')).toBe(false);
    expect(spies.saveYouTubeSource).not.toHaveBeenCalled();
    expect(spies.saveTrack).toHaveBeenCalledTimes(3);
    expect(spies.toast.mock.calls[0][0]).toContain('Failed to load playlist');
  });
});
