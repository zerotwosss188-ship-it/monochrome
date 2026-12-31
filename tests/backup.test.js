import { describe, it, expect, vi } from 'vitest';
import { loadApp } from './helpers/app-context.js';

const BACKUP_SCRIPTS = ['00-platform.js', '01-state-utils.js', '20-backup.js'];

function loadBackupApp() {
  const app = loadApp(BACKUP_SCRIPTS);
  const spies = {
    saveTrack: vi.fn(async () => {}),
    savePlaylist: vi.fn(async () => {}),
    saveYouTubeSource: vi.fn(async () => {}),
    saveSetting: vi.fn(async () => {}),
    toast: vi.fn(),
    pulseSetBpm: vi.fn(),
    localSetRate: vi.fn(),
    localApplyEq: vi.fn(),
  };
  app.define('saveTrack', spies.saveTrack);
  app.define('savePlaylist', spies.savePlaylist);
  app.define('saveYouTubeSource', spies.saveYouTubeSource);
  app.define('saveSetting', spies.saveSetting);
  app.define('toast', spies.toast);
  app.define('syncOutputVolume', () => {});
  app.define('renderSidebar', () => {});
  app.define('renderContent', () => {});
  app.define('renderQueue', () => {});
  app.define('updatePlayerUI', () => {});
  app.define('refreshStorageInfo', () => {});
  app.define('getCurrentTrack', () => null);
  app.define('getLocalTrackSignature', (filename, size) => (
    String(filename || '').trim().toLowerCase() + '|' + (Number(size) || 0)
  ));
  app.define('hasRememberedBpm', () => false);
  app.define('getMatchingEqPreset', () => 'flat');
  app.define('PulseEngine', { setBpm: spies.pulseSetBpm, onPlaybackChange() {} });
  app.define('LocalEngine', { setPlaybackRate: spies.localSetRate, applyEq: spies.localApplyEq });
  return { app, spies };
}

describe('backup export helpers', () => {
  const app = loadApp(BACKUP_SCRIPTS);

  it('strips audio blobs from exported track metadata', () => {
    const sanitized = JSON.parse(app.run(`JSON.stringify(sanitizeTrackForBackup({
      id: 't1', title: 'Song', blob: { secret: true }, duration: 10,
    }))`));
    expect(sanitized).toEqual({ id: 't1', title: 'Song', duration: 10 });
  });

  it('sanitizes filenames for exports', () => {
    expect(app.run('safeFilename("a/b:c*?\\"<>|.mp3")')).toBe('a_b_c_.mp3');
    expect(app.run('safeFilename("   ")')).toBe('file');
    expect(app.run('safeFilename("x".repeat(200))')).toHaveLength(120);
  });
});

describe('applyBackup validation', () => {
  it('rejects unsafe sources, tracks and playlist references from a backup', async () => {
    const { app, spies } = loadBackupApp();
    const payload = {
      youtubeSources: [
        {
          id: 'src1',
          playlistId: 'PL_ok-1',
          title: '  Playlist  ',
          videoIds: ['dQw4w9WgXcQ', 'bad id', '<script>'],
          thumbnail: 'https://evil.example/x.jpg',
          pulseBpm: 500,
        },
        { id: 'src2', playlistId: 'bad id', title: 123, videoIds: 'not-an-array', thumbnail: 'https://i.ytimg.com/vi/ok.jpg' },
      ],
      tracks: [
        {
          id: 'yt1', type: 'youtube', videoId: 'dQw4w9WgXcQ', title: '  Song  ', artist: '',
          thumbnail: 'https://evil.example/x.jpg', duration: '250', addedAt: 5,
          playCount: -4, lastPlayedAt: -9, resumeAt: -2, pulseBpm: 999,
          youtubeSourceId: 'src1', youtubePlaylistId: 'PL_ok-1', youtubePlaylistIndex: '2',
        },
        {
          id: 'yt2', type: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'X'.repeat(600), artist: 'A'.repeat(400),
          thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg', addedAt: 3,
          youtubeSourceId: 'src2', youtubePlaylistId: 'bad id', pulseBpm: 10,
        },
        { id: 'yt3', type: 'youtube', videoId: 'bad&id', title: 'Rejected', addedAt: 4 },
        {
          id: 'yt4', type: 'youtube', videoId: 'ok_id-2', thumbnail: 'not-a-url', addedAt: 2,
          duration: -5, youtubeSourceId: 'missing', youtubePlaylistId: 'PL_ok-1',
        },
        { id: 'loc-missing', type: 'local', title: 'Not stored', filename: 'gone.mp3' },
      ],
      playlists: [
        {
          id: 'pl1', name: 'N'.repeat(120), trackIds: ['yt1', 'missing', 'yt3', 'yt1'],
          createdAt: 123, youtubeSourceId: 'src1',
        },
        { id: 'pl2', name: 'Second', trackIds: ['yt4', 'loc-missing'], youtubeSourceId: 'nope' },
      ],
      settings: {
        volume: 9,
        muted: 'yes',
        shuffle: true,
        repeat: 'sometimes',
        pulseEnabled: true,
        pulseBpm: 999,
        pulseIntensity: 'extreme',
        librarySort: 'evil',
        playbackRate: 3,
        eqBands: [99, -99, 0, 0, 0],
      },
    };

    await app.call('applyBackup', payload);

    const src1 = app.run('state.youtubeSources.get("src1")');
    expect(src1.playlistId).toBe('PL_ok-1');
    expect(src1.title).toBe('  Playlist  ');
    expect(Array.from(src1.videoIds)).toEqual(['dQw4w9WgXcQ']);
    expect(src1.thumbnail).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg');
    expect(src1.pulseBpm).toBe(180);

    const src2 = app.run('state.youtubeSources.get("src2")');
    expect(src2.playlistId).toBe('');
    expect(src2.title).toBe('YouTube Playlist');
    expect(Array.from(src2.videoIds)).toEqual([]);
    expect(src2.thumbnail).toBe('https://i.ytimg.com/vi/ok.jpg');

    expect(Array.from(app.run('state.tracks.keys()'))).toEqual(['yt4', 'yt2', 'yt1']);

    const yt1 = app.run('state.tracks.get("yt1")');
    expect(yt1.thumbnail).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg');
    expect(yt1.duration).toBe(250);
    expect(yt1.addedAt).toBe(5);
    expect(yt1.playCount).toBe(0);
    expect(yt1.lastPlayedAt).toBe(0);
    expect(yt1.resumeAt).toBe(0);
    expect(yt1.pulseBpm).toBe(180);
    expect(yt1.youtubeSourceId).toBe('src1');
    expect(yt1.youtubePlaylistId).toBe('PL_ok-1');
    expect(yt1.youtubePlaylistIndex).toBe(2);

    const yt2 = app.run('state.tracks.get("yt2")');
    expect(yt2.title).toHaveLength(500);
    expect(yt2.artist).toHaveLength(300);
    expect(yt2.youtubePlaylistId).toBeNull();
    expect(yt2.youtubePlaylistIndex).toBeNull();
    expect(yt2.pulseBpm).toBe(60);

    const yt4 = app.run('state.tracks.get("yt4")');
    expect(yt4.thumbnail).toBe('https://i.ytimg.com/vi/ok_id-2/mqdefault.jpg');
    expect(yt4.duration).toBe(0);
    expect(yt4.youtubeSourceId).toBeNull();
    expect(yt4.youtubePlaylistId).toBeNull();

    // pl1 was an auto-created mirror of src1 holding only source tracks: dropped.
    expect(app.run('state.playlists.has("pl1")')).toBe(false);
    // pl2 points at a source that doesn't exist, so it's restored as a normal playlist.
    const pl2 = app.run('state.playlists.get("pl2")');
    expect(Array.from(pl2.trackIds)).toEqual(['yt4']);
    expect(pl2.youtubeSourceId).toBeUndefined();

    expect(spies.saveYouTubeSource).toHaveBeenCalledTimes(2);
    expect(spies.saveTrack).toHaveBeenCalledTimes(3);
    expect(spies.savePlaylist).toHaveBeenCalledTimes(1);

    expect(app.run('state.volume')).toBe(1);
    expect(app.run('state.muted')).toBe(false);
    expect(app.run('state.shuffle')).toBe(true);
    expect(app.run('state.repeat')).toBe('off');
    expect(app.run('state.pulseDefaultBpm')).toBe(180);
    expect(spies.pulseSetBpm).toHaveBeenCalledWith(180, { persistDefault: false });
    expect(app.run('state.pulseIntensity')).toBe('balanced');
    expect(app.run('state.librarySort')).toBe('added');
    expect(app.run('state.playbackRate')).toBe(1);
    expect(Array.from(app.run('state.eqBands'))).toEqual([12, -12, 0, 0, 0]);
    expect(spies.localSetRate).not.toHaveBeenCalled();
    expect(spies.localApplyEq).toHaveBeenCalledTimes(1);
  });

  it('restores a legacy mirror playlist as a normal playlist with only user-added tracks', async () => {
    const { app, spies } = loadBackupApp();
    app.run(`
      state.tracks.set('loc1', {
        id: 'loc1', type: 'local', title: 'Local', artist: 'A', duration: 100,
        filename: 'local.mp3', size: 42, blob: { keep: true },
      });
    `);

    await app.call('applyBackup', {
      youtubeSources: [
        { id: 'src1', playlistId: 'PL_ok-1', title: 'Mix', videoIds: ['dQw4w9WgXcQ'] },
      ],
      tracks: [
        {
          id: 'yt1', type: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'Song', artist: 'YT',
          youtubeSourceId: 'src1', youtubePlaylistId: 'PL_ok-1', youtubePlaylistIndex: 0,
        },
      ],
      playlists: [
        {
          id: 'pl-mirror', name: 'Old Mirror', createdAt: 10, youtubeSourceId: 'src1',
          trackIds: ['yt1', 'loc1', 'missing', 'yt1'],
        },
      ],
    });

    const pl = app.run('state.playlists.get("pl-mirror")');
    expect(pl.name).toBe('Old Mirror');
    expect(Array.from(pl.trackIds)).toEqual(['loc1']);
    expect(pl.youtubeSourceId).toBeUndefined();
    expect(spies.savePlaylist).toHaveBeenCalledTimes(1);
  });

  it('merges local metadata onto existing tracks without restoring audio or adding unknown files', async () => {
    const { app, spies } = loadBackupApp();
    app.run(`
      state.tracks.set('loc1', {
        id: 'loc1', type: 'local', title: 'Original', artist: 'Old Artist',
        duration: 100, playCount: 2, filename: 'song.mp3', size: 123, blob: { keep: true },
      });
      state.tracks.set('loc2', {
        id: 'loc2', type: 'local', title: 'By File', artist: 'A',
        duration: 0, playCount: 0, filename: 'same.mp3', size: 99, blob: { keep: true },
      });
    `);

    await app.call('applyBackup', {
      tracks: [
        { id: 'loc1', type: 'local', title: 'Renamed', artist: 'New Artist', duration: 999, playCount: 5, pulseBpm: 300 },
        { id: 'different-id', type: 'local', filename: 'same.mp3', size: 99, title: 'Matched By Signature', artist: 'B', playCount: 1, pulseBpm: 80 },
        { id: 'missing', type: 'local', title: 'Gone', filename: 'gone.mp3', size: 5 },
      ],
      playlists: [],
    });

    const loc1 = app.run('state.tracks.get("loc1")');
    expect(loc1.title).toBe('Renamed');
    expect(loc1.artist).toBe('New Artist');
    expect(loc1.playCount).toBe(5);
    expect(loc1.pulseBpm).toBe(180);
    expect(loc1.blob.keep).toBe(true);

    expect(app.run('state.tracks.has("different-id")')).toBe(false);
    const loc2 = app.run('state.tracks.get("loc2")');
    expect(loc2.title).toBe('Matched By Signature');
    expect(loc2.artist).toBe('B');
    expect(loc2.playCount).toBe(1);
    expect(loc2.pulseBpm).toBe(80);
    expect(loc2.blob.keep).toBe(true);

    expect(app.run('state.tracks.size')).toBe(2);
    expect(spies.saveTrack).toHaveBeenCalledTimes(2);
    expect(spies.toast.mock.calls[0][0]).toContain('local track without audio skipped');
  });
});
