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
  const linkedPlaylist = getLinkedPlaylistForSource(sourceId);
  const linkedSnap = linkedPlaylist ? {
    id: linkedPlaylist.id,
    name: linkedPlaylist.name,
    trackIds: linkedPlaylist.trackIds.slice(),
    createdAt: linkedPlaylist.createdAt || 0,
    youtubeSourceId: sourceId,
  } : null;
  let removedLinkedPlaylist = null;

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
    if (linkedPlaylist) {
      if (linkedPlaylist.trackIds.length === 0) {
        // The auto-created playlist only held tracks from this source: remove it too.
        state.playlists.delete(linkedPlaylist.id);
        await idbDelete(state.db, 'playlists', linkedPlaylist.id);
        removedLinkedPlaylist = linkedSnap;
        if (state.currentPlaylistId === linkedPlaylist.id) state.currentPlaylistId = null;
      } else {
        // Keep it as a normal playlist if the user added other tracks to it.
        delete linkedPlaylist.youtubeSourceId;
        await savePlaylist(linkedPlaylist);
      }
    }
  } catch (e) { console.error('YouTube playlist removal failed:', e); }

  pruneQueueForRemovedTracks(idSet, wasCurrent);

  renderSidebar();
  renderContent();
  renderQueue();
  updatePlayerUI();

  toast('Removed YouTube playlist' + (removedTracks.length ? ' (' + removedTracks.length + ' tracks)' : ''), undefined, {
    actionLabel: 'Undo',
    duration: 7000,
    onAction: async () => {
      state.youtubeSources.set(source.id, source);
      await saveYouTubeSource(source);
      for (const t of removedTracks) {
        state.tracks.set(t.id, t);
        await saveTrack(t);
      }
      if (removedLinkedPlaylist) {
        const restoredPl = Object.assign({}, removedLinkedPlaylist, { trackIds: removedLinkedPlaylist.trackIds.slice() });
        state.playlists.set(restoredPl.id, restoredPl);
        await savePlaylist(restoredPl);
      } else if (linkedPlaylist && state.playlists.has(linkedPlaylist.id)) {
        linkedPlaylist.youtubeSourceId = sourceId;
        await savePlaylist(linkedPlaylist);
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

function getLinkedPlaylistForSource(sourceId) {
  for (const pl of state.playlists.values()) {
    if (pl.youtubeSourceId === sourceId) return pl;
  }
  return null;
}

async function ensureLinkedPlaylistForSource(source) {
  if (!source) return null;
  const existing = getLinkedPlaylistForSource(source.id);
  if (existing) return existing;
  const srcTracks = Array.from(state.tracks.values()).filter((t) => t.youtubeSourceId === source.id);
  if (srcTracks.length === 0) return null;
  const byId = new Map(srcTracks.map((t) => [t.id, t]));
  const orderedIds = [];
  for (const vid of Array.isArray(source.videoIds) ? source.videoIds : []) {
    const id = 'yt_' + vid;
    if (byId.has(id) && !orderedIds.includes(id)) orderedIds.push(id);
  }
  srcTracks
    .slice()
    .sort((a, b) => (Number(a.youtubePlaylistIndex) || 0) - (Number(b.youtubePlaylistIndex) || 0))
    .forEach((t) => { if (!orderedIds.includes(t.id)) orderedIds.push(t.id); });
  const pl = {
    id: uid('pl'),
    name: uniquePlaylistName(String(source.title || 'YouTube Playlist').slice(0, 80)),
    trackIds: orderedIds,
    createdAt: source.addedAt || Date.now(),
    youtubeSourceId: source.id,
  };
  state.playlists.set(pl.id, pl);
  await savePlaylist(pl);
  return pl;
}

function uniquePlaylistName(base) {
  const root = String(base || 'YouTube Playlist').trim() || 'YouTube Playlist';
  const taken = new Set(Array.from(state.playlists.values()).map((p) => String(p.name || '').toLowerCase()));
  if (!taken.has(root.toLowerCase())) return root;
  let n = 2;
  while (taken.has((root + ' (' + n + ')').toLowerCase())) n++;
  return root + ' (' + n + ')';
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
