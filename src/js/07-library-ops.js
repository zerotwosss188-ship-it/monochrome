'use strict';

/* ============================================================================
   8. TRACK & PLAYLIST OPERATIONS
   ============================================================================ */
function capturePlaylistSnapshots(trackIds) {
  const idSet = new Set(trackIds);
  const snapshots = [];
  for (const pl of state.playlists.values()) {
    if (pl.trackIds.some((id) => idSet.has(id))) {
      snapshots.push({ playlist: pl, trackIds: pl.trackIds.slice() });
    }
  }
  return snapshots;
}

async function restorePlaylistSnapshots(snapshots) {
  for (const snap of snapshots || []) {
    if (!state.playlists.has(snap.playlist.id)) continue;
    snap.playlist.trackIds = snap.trackIds.slice();
    await savePlaylist(snap.playlist);
  }
}

function clearSelectionIfRemoved(ids) {
  if (!state.selectedTrackIds || state.selectedTrackIds.size === 0) return;
  ids.forEach((id) => state.selectedTrackIds.delete(id));
}

async function removeTracks(trackIds, opts) {
  opts = opts || {};
  const ids = Array.from(new Set((trackIds || []).filter((id) => state.tracks.has(id))));
  if (ids.length === 0) return;
  const idSet = new Set(ids);
  const snapshots = ids.map((id) => state.tracks.get(id));
  const plSnaps = capturePlaylistSnapshots(ids);
  const wasCurrent = ids.includes(state.currentTrackId);

  if (wasCurrent) pausePlayback();
  ids.forEach((id) => state.tracks.delete(id));
  clearSelectionIfRemoved(ids);

  try {
    await Promise.all(ids.map((id) => idbDelete(state.db, 'tracks', id).catch(() => {})));
    for (const snap of plSnaps) {
      snap.playlist.trackIds = snap.playlist.trackIds.filter((id) => !idSet.has(id));
      await savePlaylist(snap.playlist);
    }
  } catch (e) { console.error('Track removal persistence failed:', e); }

  pruneQueueForRemovedTracks(idSet, wasCurrent);

  renderContent();
  renderQueue();
  updatePlayerUI();

  const undo = async () => {
    for (const t of snapshots) {
      if (!t) continue;
      state.tracks.set(t.id, t);
      await saveTrack(t);
    }
    await restorePlaylistSnapshots(plSnaps);
    renderSidebar();
    renderContent();
    renderQueue();
    if (!state.currentTrackId && state.isPlaying === false) updatePlayerUI();
    toast('Restored ' + snapshots.length + ' track' + (snapshots.length > 1 ? 's' : ''));
  };

  const label = snapshots.length === 1 ? 'Removed "' + (snapshots[0].title || 'track') + '"' : 'Removed ' + snapshots.length + ' tracks';
  if (opts.silent !== true) toast(label, undefined, { actionLabel: 'Undo', onAction: undo, duration: 7000 });
}

async function removeTrack(trackId) {
  await removeTracks([trackId]);
}

async function removeYouTubeSource(sourceId) {
  const source = state.youtubeSources.get(sourceId);
  if (!source) return;

  const removedTracks = [];
  for (const track of state.tracks.values()) {
    if (track.youtubeSourceId === sourceId) removedTracks.push(track);
  }
  const ids = removedTracks.map((t) => t.id);
  const idSet = new Set(ids);
  const plSnaps = capturePlaylistSnapshots(ids);
  const wasCurrent = ids.includes(state.currentTrackId);

  if (wasCurrent) pausePlayback();
  state.youtubeSources.delete(sourceId);
  ids.forEach((id) => state.tracks.delete(id));
  clearSelectionIfRemoved(ids);
  try { await idbDelete(state.db, 'youtubeSources', sourceId); } catch (e) {}
  try {
    await Promise.all(ids.map((id) => idbDelete(state.db, 'tracks', id).catch(() => {})));
    for (const snap of plSnaps) {
      snap.playlist.trackIds = snap.playlist.trackIds.filter((id) => !idSet.has(id));
      await savePlaylist(snap.playlist);
    }
  } catch (e) { console.error('YouTube playlist removal failed:', e); }

  pruneQueueForRemovedTracks(idSet, wasCurrent);

  renderSidebar();
  renderContent();
  renderQueue();
  updatePlayerUI();

  toast('Removed YouTube playlist' + (removedTracks.length ? ' (' + countLabel(removedTracks.length, 'track') + ')' : ''), undefined, {
    actionLabel: 'Undo',
    duration: 7000,
    onAction: async () => {
      state.youtubeSources.set(source.id, source);
      await saveYouTubeSource(source);
      for (const t of removedTracks) {
        state.tracks.set(t.id, t);
        await saveTrack(t);
      }
      await restorePlaylistSnapshots(plSnaps);
      renderSidebar();
      renderContent();
      renderQueue();
      toast('Restored YouTube playlist');
    },
  });
}

async function createPlaylist(name) {
  const pl = {
    id: uid('pl'),
    name,
    trackIds: [],
    createdAt: Date.now(),
  };
  state.playlists.set(pl.id, pl);
  await savePlaylist(pl);
  renderSidebar();
  return pl;
}

// A track linked to a playlist source that no longer exists would be hidden
// from both the Library and YouTube Streams; turn it back into a single video.
async function detachOrphanedYouTubeTracks() {
  for (const t of state.tracks.values()) {
    if (t.type !== 'youtube' || !t.youtubeSourceId) continue;
    if (state.youtubeSources.has(t.youtubeSourceId)) continue;
    t.youtubeSourceId = null;
    t.youtubePlaylistId = null;
    t.youtubePlaylistIndex = null;
    try { await saveTrack(t); } catch (e) {}
  }
}

// Older versions auto-created a mirror playlist for every imported YouTube
// playlist. YouTube playlists now live only in YouTube Streams, so on load:
// - delete untouched mirror playlists,
// - keep user-added (non-source) tracks as a normal playlist,
// - detach orphaned links whose source no longer exists.
async function pruneLegacyLinkedPlaylists() {
  for (const pl of Array.from(state.playlists.values())) {
    if (!pl.youtubeSourceId) continue;
    const sourceId = pl.youtubeSourceId;
    if (!state.youtubeSources.has(sourceId)) {
      delete pl.youtubeSourceId;
      await savePlaylist(pl);
      continue;
    }
    const sourceTrackIds = new Set();
    for (const t of state.tracks.values()) {
      if (t.youtubeSourceId === sourceId) sourceTrackIds.add(t.id);
    }
    const extras = pl.trackIds.filter((id) => state.tracks.has(id) && !sourceTrackIds.has(id));
    if (extras.length === 0) {
      state.playlists.delete(pl.id);
      try { await idbDelete(state.db, 'playlists', pl.id); } catch (e) {}
    } else {
      pl.trackIds = extras;
      delete pl.youtubeSourceId;
      await savePlaylist(pl);
    }
  }
}

async function addTrackToPlaylist(playlistId, trackId) {
  const pl = state.playlists.get(playlistId);
  if (!pl) return;
  if (!pl.trackIds.includes(trackId)) {
    pl.trackIds.push(trackId);
    await savePlaylist(pl);
    toast('Added to "' + pl.name + '"');
    if (state.currentPlaylistId === playlistId) renderContent();
  } else {
    toast('Already in "' + pl.name + '"');
  }
}

async function removeTrackFromPlaylist(playlistId, trackId) {
  const pl = state.playlists.get(playlistId);
  if (!pl) return;
  const idx = pl.trackIds.indexOf(trackId);
  if (idx < 0) return;
  const snapshot = pl.trackIds.slice();
  pl.trackIds.splice(idx, 1);
  await savePlaylist(pl);
  renderContent();
  toast('Removed from playlist', undefined, {
    actionLabel: 'Undo',
    duration: 7000,
    onAction: async () => {
      if (!state.playlists.has(playlistId)) return;
      pl.trackIds = snapshot.slice();
      await savePlaylist(pl);
      if (state.view === 'playlists' && state.currentPlaylistId === playlistId) renderContent();
      toast('Restored to playlist');
    },
  });
}
