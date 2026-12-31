'use strict';

/* ============================================================================
   12. RENDERING
   ============================================================================ */
function getAllTracks() {
  return Array.from(state.tracks.values())
    .sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
}

function isLibraryTrack(track) {
  // Tracks owned by an imported YouTube playlist live in YouTube Streams only;
  // the Library lists local files and standalone YouTube videos.
  return !!track && !(track.type === 'youtube' && track.youtubeSourceId);
}

function getLibraryTracks() {
  return getAllTracks().filter(isLibraryTrack);
}

function getLocalTracks() {
  return getAllTracks().filter((t) => t.type === 'local');
}

function getYouTubeTracks() {
  return getAllTracks().filter((t) => t.type === 'youtube');
}

// Imported YouTube playlists stay stored only in state.youtubeSources. The
// Playlists page and sidebar show derived entries (no mirrored playlists are
// saved) and open them directly in YouTube Streams.
function getYouTubePlaylistEntries() {
  const tracksBySource = new Map();
  for (const t of getAllTracks()) {
    if (t.type !== 'youtube' || !t.youtubeSourceId) continue;
    if (!tracksBySource.has(t.youtubeSourceId)) tracksBySource.set(t.youtubeSourceId, []);
    tracksBySource.get(t.youtubeSourceId).push(t);
  }
  return Array.from(state.youtubeSources.values())
    .map((source) => ({ source, tracks: tracksBySource.get(source.id) || [] }))
    .filter((entry) => entry.tracks.length > 0)
    .sort((a, b) => (a.source.addedAt || 0) - (b.source.addedAt || 0));
}

function filterTracks(tracks) {
  if (!state.search || !state.search.trim()) return tracks;
  const q = state.search.toLowerCase().trim();
  return tracks.filter((t) => {
    const title = (t.title || '').toLowerCase();
    const artist = (t.artist || '').toLowerCase();
    return title.includes(q) || artist.includes(q);
  });
}

function renderTrackRowHtml(track) {
  const isCurrent = state.currentTrackId === track.id;
  const isPlaying = isCurrent && state.isPlaying;
  const playIcon = isPlaying ? 'i-pause' : 'i-play';
  const art = getTrackArtUrl(track);
  const rowAttrs = artAttrs(art, track.title || 'Untitled');
  const selecting = !!state.selectionMode;
  const selected = selecting && state.selectedTrackIds.has(track.id);
  const safeTitle = escapeHtml(track.title || 'Untitled');

  return (
    '<div class="track-row has-art-fill' + (isCurrent ? ' current' : '') + (isPlaying ? ' playing' : '') +
      (selecting ? ' selecting' : '') + (selected ? ' selected' : '') +
      '" data-track-id="' + escapeHtml(track.id) + '" ' + rowAttrs + '>' +
      (selecting
        ? '<button type="button" class="row-check" data-action="select" role="checkbox" aria-checked="' + (selected ? 'true' : 'false') + '" aria-label="Select ' + safeTitle + '">' +
            '<svg class="ico" aria-hidden="true"><use href="#i-check"/></svg>' +
          '</button>'
        : '') +
      '<div class="thumb-wrap">' +
        renderThumbHtml(track) +
        '<span class="row-eq" aria-hidden="true"><i></i><i></i><i></i></span>' +
        '<button class="thumb-play" data-action="play" title="Play/Pause" aria-label="Play or pause ' + safeTitle + '">' +
          '<svg class="ico ico-sm"><use href="#' + playIcon + '"/></svg>' +
        '</button>' +
      '</div>' +
      '<div class="track-info">' +
        '<div class="track-title">' + safeTitle + '</div>' +
        '<div class="track-artist">' + escapeHtml(track.artist || '') + '</div>' +
      '</div>' +
      '<span class="badge ' + (track.type === 'youtube' ? 'yt' : '') + '">' +
        (track.type === 'youtube' ? 'YT' : 'Local') +
      '</span>' +
      '<span class="track-duration">' + formatDurationDisplay(track) + '</span>' +
      '<div class="row-actions">' +
        '<button class="icon-btn" data-action="play-next" title="Play next" aria-label="Play ' + safeTitle + ' next">' +
          '<svg class="ico ico-sm"><use href="#i-next"/></svg>' +
        '</button>' +
        '<button class="icon-btn" data-action="add-queue" title="Add to queue" aria-label="Add ' + safeTitle + ' to queue">' +
          '<svg class="ico ico-sm"><use href="#i-queue"/></svg>' +
        '</button>' +
        '<button class="icon-btn" data-action="add-to-playlist" title="Add to playlist" aria-label="Add ' + safeTitle + ' to playlist">' +
          '<svg class="ico ico-sm"><use href="#i-plus"/></svg>' +
        '</button>' +
        '<button class="icon-btn" data-action="remove" title="Remove" aria-label="Remove ' + safeTitle + '">' +
          '<svg class="ico ico-sm"><use href="#i-close"/></svg>' +
        '</button>' +
      '</div>' +
    '</div>'
  );
}

function toggleTrackFromRow(trackId, contextIds) {
  if (state.currentTrackId === trackId) {
    if (state.isPlaying) pausePlayback();
    else resumePlayback();
  } else {
    playFromContext(trackId, contextIds);
  }
}

function attachTrackRowListeners(container, contextTracks, options) {
  options = options || {};
  const { onRemove, onAddToPlaylist } = options;
  const contextIds = contextTracks.map((t) => t.id);

  container.querySelectorAll('.track-row').forEach((row) => {
    const trackId = row.dataset.trackId;

    const playBtn = row.querySelector('[data-action="play"]');
    if (playBtn) {
      playBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleTrackFromRow(trackId, contextIds);
      });
    }

    const checkBtn = row.querySelector('[data-action="select"]');
    if (checkBtn) {
      checkBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleTrackSelection(trackId);
      });
    }

    row.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      if (state.selectionMode) {
        toggleTrackSelection(trackId);
        return;
      }
      toggleTrackFromRow(trackId, contextIds);
    });

    const playNextBtn = row.querySelector('[data-action="play-next"]');
    if (playNextBtn) {
      playNextBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        playNextInQueue(trackId);
      });
    }

    const addQueueBtn = row.querySelector('[data-action="add-queue"]');
    if (addQueueBtn) {
      addQueueBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        addToQueue(trackId);
      });
    }

    const removeBtn = row.querySelector('[data-action="remove"]');
    if (removeBtn) {
      removeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (onRemove) onRemove(trackId);
        else removeTrack(trackId);
      });
    }

    const addBtn = row.querySelector('[data-action="add-to-playlist"]');
    if (addBtn) {
      addBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (onAddToPlaylist) onAddToPlaylist(trackId);
        else showAddToPlaylistModal(trackId);
      });
    }
  });
}

/* ---- Batch selection (Library) ---- */
function toggleTrackSelection(trackId) {
  if (!state.tracks.has(trackId)) return;
  if (state.selectedTrackIds.has(trackId)) state.selectedTrackIds.delete(trackId);
  else state.selectedTrackIds.add(trackId);
  document.querySelectorAll('.track-row').forEach((row) => {
    if (row.dataset.trackId !== trackId) return;
    const selected = state.selectedTrackIds.has(trackId);
    row.classList.toggle('selected', selected);
    const check = row.querySelector('[data-action="select"]');
    if (check) check.setAttribute('aria-checked', selected ? 'true' : 'false');
  });
  updateSelectionBar();
}

function updateSelectionBar() {
  const bar = document.querySelector('.selection-bar');
  if (!bar) return;
  const count = state.selectedTrackIds.size;
  const countEl = bar.querySelector('[data-sel-count]');
  if (countEl) countEl.textContent = count + ' selected';
  bar.querySelectorAll('[data-sel-act]').forEach((btn) => {
    const act = btn.dataset.selAct;
    if (act === 'all') {
      const rows = Array.from(document.querySelectorAll('#content .track-row[data-track-id]'));
      const allSelected = rows.length > 0 && rows.every((r) => state.selectedTrackIds.has(r.dataset.trackId));
      btn.textContent = allSelected ? 'Select none' : 'Select all';
      return;
    }
    btn.disabled = count === 0;
  });
}

function getSelectedTrackIdsInView() {
  const ids = [];
  document.querySelectorAll('#content .track-row[data-track-id]').forEach((row) => {
    if (state.selectedTrackIds.has(row.dataset.trackId)) ids.push(row.dataset.trackId);
  });
  return ids;
}

function exitSelectionMode() {
  state.selectionMode = false;
  state.selectedTrackIds.clear();
  renderContent();
}

/* ---- Continue Listening strip ---- */
function getContinueTracks() {
  return Array.from(state.tracks.values())
    .filter((t) => getResumePosition(t) > 0 && t.lastPlayedAt)
    .sort((a, b) => (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0))
    .slice(0, 8);
}

function renderContinueCardHtml(track) {
  const pos = getResumePosition(track);
  const dur = Number(track.duration) || 0;
  const pct = dur > 0 ? clampNum(Math.round((pos / dur) * 100), 2, 100) : 4;
  const art = getTrackArtUrl(track);
  const meta = formatTime(pos) + (dur > 0 ? ' / ' + formatTime(dur) : '');
  return (
    '<button type="button" class="continue-card has-art-fill" data-continue-id="' + escapeHtml(track.id) + '" ' +
      artAttrs(art, track.title || 'Track') +
      ' aria-label="Resume ' + escapeHtml(track.title || 'track') + '">' +
      '<span class="continue-art">' + renderThumbHtml(track) + '</span>' +
      '<span class="continue-info">' +
        '<span class="continue-title">' + escapeHtml(track.title || 'Untitled') + '</span>' +
        '<span class="continue-meta">' + meta + '</span>' +
        '<span class="continue-progress"><i style="width:' + pct + '%"></i></span>' +
      '</span>' +
      '<span class="continue-play"><svg class="ico ico-sm"><use href="#i-play"/></svg></span>' +
    '</button>'
  );
}

function refreshContinueStrip() {
  const box = $('continueSection');
  if (!box) return;
  const searching = state.search && state.search.trim();
  const tracks = searching ? [] : getContinueTracks();
  if (tracks.length === 0) {
    box.innerHTML = '';
    box.style.display = 'none';
    return;
  }
  box.style.display = '';
  box.innerHTML =
    '<div class="section-head">' +
      '<div class="section-title">Continue Listening</div>' +
      '<div class="section-sub">Pick up where you left off</div>' +
    '</div>' +
    '<div class="continue-strip">' + tracks.map(renderContinueCardHtml).join('') + '</div>';

  const ids = tracks.map((t) => t.id);
  box.querySelectorAll('[data-continue-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.continueId;
      if (!state.tracks.has(id)) return;
      if (state.currentTrackId === id) {
        if (!state.isPlaying) resumePlayback();
        return;
      }
      playFromContext(id, ids, { resume: true });
    });
  });
  ArtColors.hydrate(box);
  syncContinueCardToPlayback();
}

function updateContinueCardProgress(track, time, dur) {
  if (!track) return;
  const box = $('continueSection');
  if (!box) return;
  const cards = box.querySelectorAll('[data-continue-id]');
  let card = null;
  for (const el of cards) {
    if (el.dataset && el.dataset.continueId === track.id) { card = el; break; }
  }
  if (!card) return;
  const metaEl = card.querySelector('.continue-meta');
  const barEl = card.querySelector('.continue-progress i');
  const d = Number(dur) || 0;
  const pos = Math.max(0, Number(time) || 0);
  if (metaEl) metaEl.textContent = formatTime(pos) + (d > 0 ? ' / ' + formatTime(d) : '');
  if (barEl) barEl.style.width = (d > 0 ? clampNum(Math.round((pos / d) * 100), 2, 100) : 4) + '%';
}

function syncContinueCardToPlayback() {
  // Only mirror live playback while a track is actually playing; paused/ended
  // states refresh the strip from the saved resume position instead.
  if (!state.isPlaying || !state.activeEngine) return;
  const track = typeof getCurrentTrack === 'function' ? getCurrentTrack() : null;
  if (!track || typeof getPlaybackPosition !== 'function') return;
  const pos = getPlaybackPosition();
  updateContinueCardProgress(track, pos.time, pos.dur);
}

/* ---- Rich hero banner (shared by playlist + YouTube views) ---- */
function heroChipHtml(text) {
  return '<span class="meta-chip">' + escapeHtml(text) + '</span>';
}

function heroChipsHtml(trackCount, totalDur, extraLabel) {
  let html = '';
  if (trackCount > 0) html += heroChipHtml(trackCount + (trackCount === 1 ? ' track' : ' tracks'));
  if (totalDur > 0) html += heroChipHtml(formatTime(totalDur) + ' total');
  if (extraLabel) html += heroChipHtml(extraLabel);
  return html;
}

function renderHeroBannerHtml(o) {
  const bgUrl = o.bgUrl || '';
  const styles = [];
  if (bgUrl) {
    styles.push('--hero-img:url(' + escapeHtml(bgUrl) + ')');
    styles.push('--art-img:url(' + escapeHtml(bgUrl) + ')');
  }
  const attrs = [];
  if (o.paletteSrc) attrs.push('data-art-src="' + escapeHtml(o.paletteSrc) + '"');
  attrs.push('data-art-title="' + escapeHtml(o.title || 'Playlist') + '"');
  if (styles.length) attrs.push('style="' + styles.join(';') + '"');
  return (
    '<div class="hero-banner' + (bgUrl ? '' : ' no-bg') + '" ' + attrs.join(' ') + '>' +
      '<div class="hero-bg" aria-hidden="true"></div>' +
      '<div class="hero-shade" aria-hidden="true"></div>' +
      '<div class="hero-art' + (o.singleArt ? ' single' : '') + '">' + o.artHtml + '</div>' +
      '<div class="hero-meta">' +
        '<div class="hero-kicker">' + escapeHtml(o.kicker || '') + '</div>' +
        '<div class="hero-title">' + escapeHtml(o.title || 'Untitled') + '</div>' +
        '<div class="hero-chips">' + (o.chipsHtml || '') + '</div>' +
        '<div class="hero-actions">' + (o.actionsHtml || '') + '</div>' +
      '</div>' +
    '</div>'
  );
}

function shuffleArray(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = a[i]; a[i] = a[j]; a[j] = tmp;
  }
  return a;
}

function shuffleAndPlay(ids) {
  if (!ids || ids.length === 0) return;
  const shuffled = shuffleArray(ids);
  if (!state.shuffle) {
    state.shuffle = true;
    saveSetting('shuffle', true);
  }
  playFromContext(shuffled[0], shuffled);
}

function sortTracksForLibrary(tracks, mode) {
  const arr = tracks.slice();
  const byTitle = (a, b) => String(a.title || '').localeCompare(String(b.title || ''), undefined, { sensitivity: 'base' });
  if (mode === 'title') arr.sort(byTitle);
  else if (mode === 'artist') {
    arr.sort((a, b) => String(a.artist || '').localeCompare(String(b.artist || ''), undefined, { sensitivity: 'base' }) || byTitle(a, b));
  } else if (mode === 'duration') {
    arr.sort((a, b) => (Number(b.duration) || 0) - (Number(a.duration) || 0) || byTitle(a, b));
  } else if (mode === 'played') {
    arr.sort((a, b) => (Number(b.playCount) || 0) - (Number(a.playCount) || 0) || (Number(b.lastPlayedAt) || 0) - (Number(a.lastPlayedAt) || 0) || byTitle(a, b));
  } else {
    arr.sort((a, b) => (Number(a.addedAt) || 0) - (Number(b.addedAt) || 0));
  }
  return arr;
}

function setSelectedInView(selectAll) {
  const rows = Array.from(document.querySelectorAll('#content .track-row[data-track-id]'));
  rows.forEach((row) => {
    const id = row.dataset.trackId;
    if (!id) return;
    if (selectAll) state.selectedTrackIds.add(id);
    else state.selectedTrackIds.delete(id);
    row.classList.toggle('selected', selectAll);
    const check = row.querySelector('[data-action="select"]');
    if (check) check.setAttribute('aria-checked', selectAll ? 'true' : 'false');
  });
  updateSelectionBar();
}
