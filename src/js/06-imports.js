'use strict';

/* ============================================================================
   7. IMPORT TRACKS (LOCAL + YOUTUBE)
   ============================================================================ */
function extractTitleFromFilename(filename) {
  let name = filename.replace(/\.[^.]+$/, '');
  name = name.replace(/_+/g, ' ');
  name = name.replace(/^\s*\d+[\s.\-)]+/, '');
  name = name.replace(/\s+/g, ' ').trim();
  return name || filename;
}

function getAudioDuration(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    let done = false;

    const cleanup = () => {
      audio.onloadedmetadata = null;
      audio.onerror = null;
      URL.revokeObjectURL(url);
    };

    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      if (done) return;
      done = true;
      const d = isFinite(audio.duration) ? audio.duration : 0;
      cleanup();
      resolve(d);
    };
    audio.onerror = () => {
      if (done) return;
      done = true;
      cleanup();
      reject(new Error('Could not read audio metadata'));
    };
    audio.src = url;
  });
}

let importTaskSeq = 0;

function renderImportStatus() {
  const el = $('importStatus');
  if (!el) return;
  const t = state.importTask;
  if (!t) {
    el.hidden = true;
    el.innerHTML = '';
    return;
  }
  el.hidden = false;
  const pct = t.total > 0 ? Math.max(0, Math.min(100, Math.round((t.current / t.total) * 100))) : null;
  let html = '<span class="import-spinner" aria-hidden="true"></span><div class="import-status-text">';
  html += '<span>' + escapeHtml(t.label || 'Importing…') + '</span>';
  if (t.detail) html += '<span class="import-status-sub">' + escapeHtml(t.detail) + '</span>';
  if (pct !== null) html += '<div class="import-bar" aria-hidden="true"><i style="width:' + pct + '%"></i></div>';
  html += '</div>';
  el.innerHTML = html;
}

function startImportTask(type, total, label) {
  const id = ++importTaskSeq;
  state.importTask = { id, type, total: total || 0, current: 0, label: label || 'Importing…', detail: '' };
  renderImportStatus();
  return id;
}

function updateImportTask(id, patch) {
  if (!state.importTask || state.importTask.id !== id) return;
  Object.assign(state.importTask, patch);
  renderImportStatus();
}

function finishImportTask(id) {
  if (state.importTask && state.importTask.id === id) {
    state.importTask = null;
    renderImportStatus();
    renderContent();
  }
}

function isImporting(type) {
  return !!(state.importTask && state.importTask.type === type);
}

function renderSkeletonRowsHtml(count) {
  let html = '<div class="skeleton-wrap" aria-hidden="true">';
  for (let i = 0; i < (count || 3); i++) {
    html +=
      '<div class="skeleton-row">' +
        '<span class="sk sk-art"></span>' +
        '<span class="sk-lines"><span class="sk sk-line" style="width:' + (38 + i * 9) + '%"></span>' +
        '<span class="sk sk-line short"></span></span>' +
      '</div>';
  }
  return html + '</div>';
}

function getLocalTrackSignature(filename, size) {
  return String(filename || '').trim().toLowerCase() + '|' + (Number(size) || 0);
}

async function addLocalFiles(files) {
  const fileArray = Array.from(files || []);
  if (fileArray.length === 0) return;

  const existing = new Set();
  for (const t of state.tracks.values()) {
    if (t.type === 'local') existing.add(getLocalTrackSignature(t.filename || t.title, t.size));
  }

  let added = 0;
  let unsupported = 0;
  let duplicates = 0;
  let metadataWarnings = 0;
  const taskId = startImportTask('local', fileArray.length, 'Importing local files…');
  updateImportTask(taskId, { detail: 'Reading file 1 of ' + fileArray.length });
  if (state.view === 'library') renderContent();

  for (let i = 0; i < fileArray.length; i++) {
    const file = fileArray[i];
    updateImportTask(taskId, {
      current: i,
      detail: (i + 1) + ' of ' + fileArray.length + ' · ' + file.name,
    });
    // Let the progress UI paint between large files.
    await new Promise((resolve) => setTimeout(resolve, 0));

    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const ok =
      SUPPORTED_AUDIO_EXTS.includes(ext) ||
      (file.type && file.type.startsWith('audio/'));
    if (!ok) { unsupported++; continue; }

    const sig = getLocalTrackSignature(file.name, file.size);
    if (existing.has(sig)) { duplicates++; continue; }
    existing.add(sig);

    const id = uid('local');
    const track = {
      id,
      type: 'local',
      title: extractTitleFromFilename(file.name),
      artist: 'Local File',
      duration: 0,
      blob: file,
      filename: file.name,
      size: file.size,
      addedAt: Date.now() + i,
    };

    try {
      track.duration = await getAudioDuration(file);
    } catch (e) {
      metadataWarnings++;
    }

    state.tracks.set(id, track);
    await saveTrack(track);
    added++;
  }

  updateImportTask(taskId, { current: fileArray.length });
  finishImportTask(taskId);

  const parts = [];
  if (added > 0) parts.push('Added ' + added + ' local track' + (added > 1 ? 's' : ''));
  if (duplicates > 0) parts.push(duplicates + ' duplicate' + (duplicates > 1 ? 's' : '') + ' skipped');
  if (unsupported > 0) parts.push(unsupported + ' unsupported');
  if (parts.length > 0) {
    toast(parts.join(' · '), added === 0 && duplicates === 0 ? 'error' : undefined);
  } else {
    toast('No supported audio files found', 'error');
  }
  if (metadataWarnings > 0 && added > 0) {
    toast('Some files had unreadable metadata (duration will fill in on play)');
  }
}

async function addYouTubeSource(url) {
  const parsed = parseYouTubeUrl(url);
  if (!parsed) {
    toast('Invalid YouTube URL', 'error');
    return;
  }

  if (parsed.type === 'video') {
    const id = 'yt_' + parsed.videoId;
    if (state.tracks.has(id)) {
      toast('Video already in your library');
      return;
    }

    const track = {
      id,
      type: 'youtube',
      videoId: parsed.videoId,
      youtubePlaylistId: null,
      youtubePlaylistIndex: null,
      youtubeSourceId: null,
      title: 'YouTube Video',
      artist: 'YouTube',
      thumbnail: ytThumbUrl(parsed.videoId),
      duration: 0,
      addedAt: Date.now(),
    };

    state.tracks.set(id, track);
    await saveTrack(track);
    toast('Added YouTube video');
    renderContent();

    fetchYouTubeMeta(parsed.videoId).then(async (meta) => {
      if (meta && track.title === 'YouTube Video') {
        track.title = meta.title;
        track.artist = meta.author;
        await saveTrack(track);
        if (state.currentTrackId === track.id) updatePlayerUI();
        renderContent();
      }
    });
    return;
  }

  const sourceId = 'yts_' + parsed.playlistId;
  const existingSource = state.youtubeSources.get(sourceId) || null;
  const existingSourceTracks = existingSource
    ? Array.from(state.tracks.values()).filter((t) => t.youtubeSourceId === sourceId)
    : [];
  const expectedIds = existingSource && Array.isArray(existingSource.videoIds)
    ? Array.from(new Set(existingSource.videoIds.filter((v) => typeof v === 'string' && v)))
    : [];
  const alreadyComplete = !!(existingSource && existingSourceTracks.length > 0 &&
    expectedIds.length > 0 && expectedIds.every((vid) => state.tracks.has('yt_' + vid)));

  if (alreadyComplete) {
    // Already imported. Make sure older imports also get their linked library playlist,
    // then jump straight to it.
    const hadLinked = !!getLinkedPlaylistForSource(sourceId);
    await ensureLinkedPlaylistForSource(existingSource);
    showYouTubeSource(sourceId);
    toast(hadLinked ? 'Playlist already added' : 'Playlist already in library — linked it in Playlists');
    return;
  }

  const taskId = startImportTask('youtube', 0, 'Loading YouTube playlist…');
  updateImportTask(taskId, { detail: 'Fetching video list…' });
  if (state.view === 'youtube') renderContent();

  const createdTrackIds = [];
  let linkedPlaylist = getLinkedPlaylistForSource(sourceId);
  let linkedWasNew = false;
  let linkedSnapshot = linkedPlaylist ? linkedPlaylist.trackIds.slice() : null;
  let sourceSaved = false;

  try {
    const [rawVideoIds, playlistMeta] = await Promise.all([
      fetchPlaylistVideoIds(parsed.playlistId),
      fetchYouTubePlaylistMeta(parsed.playlistId),
    ]);
    const videoIds = Array.isArray(rawVideoIds)
      ? Array.from(new Set(rawVideoIds.filter((v) => typeof v === 'string' && v)))
      : [];
    if (videoIds.length === 0) {
      finishImportTask(taskId);
      toast('Playlist is empty or unavailable', 'error');
      return;
    }
    updateImportTask(taskId, { total: videoIds.length, label: 'Adding playlist tracks…', detail: '0 of ' + videoIds.length });

    const firstThumb = ytThumbUrl(videoIds[0]);
    const fetchedTitle = playlistMeta && playlistMeta.title ? playlistMeta.title.slice(0, 120) : '';
    const existingTitle = existingSource && existingSource.title && existingSource.title !== 'YouTube Playlist' ? existingSource.title : '';
    const playlistTitle = fetchedTitle || existingTitle || 'YouTube Playlist';
    const source = Object.assign({}, existingSource || {
      id: sourceId,
      type: 'playlist',
      playlistId: parsed.playlistId,
      addedAt: Date.now(),
    }, {
      playlistId: parsed.playlistId,
      title: playlistTitle,
      thumbnail: firstThumb,
      videoIds,
    });

    // Every imported YouTube playlist also gets a regular library playlist, so it
    // shows up in the sidebar, the Playlists page and global search.
    if (!linkedPlaylist) {
      linkedPlaylist = {
        id: uid('pl'),
        name: uniquePlaylistName(playlistTitle.slice(0, 80)),
        trackIds: [],
        createdAt: Date.now(),
        youtubeSourceId: sourceId,
      };
      linkedWasNew = true;
      linkedSnapshot = [];
    } else if (linkedPlaylist.trackIds.length === 0 && linkedPlaylist.name === 'YouTube Playlist' && playlistTitle !== 'YouTube Playlist') {
      linkedPlaylist.name = uniquePlaylistName(playlistTitle.slice(0, 80));
    }

    let created = 0;
    let duplicates = 0;
    for (let i = 0; i < videoIds.length; i++) {
      const vid = videoIds[i];
      const trackId = 'yt_' + vid;
      const existing = state.tracks.get(trackId);
      if (existing) {
        duplicates++;
        // A video added earlier as a single stays in the library; attach it to this
        // playlist source so it appears inside the YouTube playlist too.
        if (existing.type === 'youtube' && !existing.youtubeSourceId) {
          existing.youtubeSourceId = sourceId;
          existing.youtubePlaylistId = parsed.playlistId;
          existing.youtubePlaylistIndex = i;
          await saveTrack(existing);
        }
        if (existing.type === 'youtube' && existing.youtubeSourceId === sourceId && !linkedPlaylist.trackIds.includes(trackId)) {
          linkedPlaylist.trackIds.push(trackId);
        }
        updateImportTask(taskId, { current: i + 1, detail: (i + 1) + ' of ' + videoIds.length });
        continue;
      }

      const track = {
        id: trackId,
        type: 'youtube',
        videoId: vid,
        youtubePlaylistId: parsed.playlistId,
        youtubePlaylistIndex: i,
        youtubeSourceId: sourceId,
        title: 'Track ' + (i + 1),
        artist: 'YouTube Playlist',
        thumbnail: ytThumbUrl(vid),
        duration: 0,
        addedAt: Date.now() + i,
      };
      state.tracks.set(trackId, track);
      await saveTrack(track);
      createdTrackIds.push(trackId);
      linkedPlaylist.trackIds.push(trackId);
      created++;
      updateImportTask(taskId, { current: i + 1, detail: (i + 1) + ' of ' + videoIds.length });
      if ((i + 1) % 25 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    }

    state.playlists.set(linkedPlaylist.id, linkedPlaylist);
    await savePlaylist(linkedPlaylist);
    state.youtubeSources.set(sourceId, source);
    state.youtubeSourceId = sourceId;
    await saveYouTubeSource(source);
    sourceSaved = true;

    fetchPlaylistTitlesInBackground(videoIds, 50);

    finishImportTask(taskId);
    const restoredCount = created + duplicates;
    let msg = 'Added "' + playlistTitle + '": ' + restoredCount + ' track' + (restoredCount === 1 ? '' : 's');
    if (duplicates) msg += ' · ' + duplicates + ' already in library';
    msg += ' · saved to Playlists';
    toast(msg, undefined, { duration: 5000 });

    // Land on the imported playlist in YouTube Streams with it selected.
    showYouTubeSource(sourceId);
  } catch (e) {
    console.error('Playlist add failed:', e);
    // Never leave a half-imported source behind (it used to block retries with
    // "Playlist already added" while showing 0 streams).
    for (const id of createdTrackIds) {
      state.tracks.delete(id);
      try { await idbDelete(state.db, 'tracks', id); } catch (err) {}
    }
    if (linkedPlaylist) {
      if (linkedWasNew) {
        state.playlists.delete(linkedPlaylist.id);
        try { await idbDelete(state.db, 'playlists', linkedPlaylist.id); } catch (err) {}
      } else {
        linkedPlaylist.trackIds = (linkedSnapshot || []).slice();
        if (linkedPlaylist.trackIds.length === 0) {
          state.playlists.delete(linkedPlaylist.id);
          try { await idbDelete(state.db, 'playlists', linkedPlaylist.id); } catch (err) {}
        } else {
          await savePlaylist(linkedPlaylist);
        }
      }
    }
    if (existingSource) {
      if (existingSourceTracks.length === 0) {
        state.youtubeSources.delete(sourceId);
        try { await idbDelete(state.db, 'youtubeSources', sourceId); } catch (err) {}
        if (state.youtubeSourceId === sourceId) state.youtubeSourceId = null;
      }
    } else if (!sourceSaved) {
      state.youtubeSources.delete(sourceId);
      try { await idbDelete(state.db, 'youtubeSources', sourceId); } catch (err) {}
    }
    finishImportTask(taskId);
    renderSidebar();
    renderContent();
    toast('Failed to load playlist: ' + (e.message || 'error'), 'error');
  }
}
