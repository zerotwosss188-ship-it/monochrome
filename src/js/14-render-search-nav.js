'use strict';

function setSearchQuery(value) {
  state.search = value || '';
  const input = $('searchInput');
  if (input && input.value !== state.search) input.value = state.search;
}

function openSearchPlaylist(playlistId) {
  setSearchQuery('');
  openPlaylist(playlistId);
}

function showYouTubeSource(sourceId) {
  if (state.selectionMode) {
    state.selectionMode = false;
    state.selectedTrackIds.clear();
  }
  if (state.search) setSearchQuery('');
  closeNowPlayingSheet({ noFocus: true });
  state.youtubeSourceId = sourceId || null;
  state.view = 'youtube';
  state.currentPlaylistId = null;
  document.querySelectorAll('.nav-btn, .mobile-nav-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === 'youtube');
  });
  renderSidebar();
  renderContent();
  const scroller = document.querySelector('.main');
  if (scroller) {
    try { scroller.scrollTo({ top: 0 }); } catch (e) {}
  }
}

function openSearchYouTubeSource(sourceId) {
  showYouTubeSource(sourceId);
}

function renderSearchResults(container) {
  const raw = state.search.trim();
  const terms = raw.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (text) => {
    const s = String(text || '').toLowerCase();
    return terms.every((term) => s.includes(term));
  };
  const allTracks = getAllTracks();
  const trackHit = (t) => matches(t.title) || matches(t.artist);
  const trackHits = allTracks.filter(trackHit);

  const playlists = Array.from(state.playlists.values())
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const playlistHits = playlists.filter((pl) => {
    if (matches(pl.name)) return true;
    return pl.trackIds.some((id) => {
      const t = state.tracks.get(id);
      return t && trackHit(t);
    });
  });

  const sources = Array.from(state.youtubeSources.values());
  const ytTracks = allTracks.filter((t) => t.type === 'youtube');
  const sourceHits = sources.filter((src) => {
    if (matches(src.title)) return true;
    return ytTracks.some((t) => t.youtubeSourceId === src.id && trackHit(t));
  });
  const singleYtHits = ytTracks.filter((t) => !t.youtubeSourceId && trackHit(t));

  const total = trackHits.length + playlistHits.length + sourceHits.length + singleYtHits.length;
  let html =
    '<div class="page-header">' +
      '<div>' +
        '<div class="page-title">Search</div>' +
        '<div class="page-subtitle">Results for “' + escapeHtml(raw) + '” · ' + total + ' match' + (total === 1 ? '' : 'es') + '</div>' +
      '</div>' +
    '</div>';

  if (total === 0) {
    html +=
      '<div class="empty">' +
        '<div class="empty-ico"><svg class="ico ico-lg"><use href="#i-search"/></svg></div>' +
        '<div class="empty-title">No results for “' + escapeHtml(raw) + '”</div>' +
        '<div class="empty-sub">Search covers track titles, artists, playlists, and YouTube streams.</div>' +
      '</div>';
    container.innerHTML = html;
    return;
  }

  if (trackHits.length > 0) {
    html +=
      '<div class="search-result-head">' +
        '<span class="search-result-title">Tracks · ' + trackHits.length + '</span>' +
        '<button type="button" class="btn-ghost btn-sm" id="searchPlayAllBtn"><svg class="ico ico-sm" aria-hidden="true"><use href="#i-play"/></svg> Play all</button>' +
      '</div>' +
      '<div class="track-list">';
    trackHits.forEach((t) => { html += renderTrackRowHtml(t); });
    html += '</div>';
  }

  if (playlistHits.length > 0) {
    html +=
      '<div class="search-result-head"><span class="search-result-title">Playlists · ' + playlistHits.length + '</span></div>' +
      '<div class="playlist-options" style="max-height:none;margin-bottom:0;">';
    playlistHits.forEach((pl) => {
      const count = pl.trackIds.filter((id) => state.tracks.has(id)).length;
      const hitCount = pl.trackIds.filter((id) => {
        const t = state.tracks.get(id);
        return t && trackHit(t);
      }).length;
      html +=
        '<button type="button" class="playlist-option search-row" data-search-playlist="' + escapeHtml(pl.id) + '">' +
          '<span class="search-row-main"><svg class="ico ico-sm" aria-hidden="true"><use href="#i-playlist"/></svg>' + escapeHtml(pl.name) + '</span>' +
          '<span class="search-row-meta">' + count + ' track' + (count === 1 ? '' : 's') +
            (matches(pl.name) ? '' : ' · ' + hitCount + ' matching') + ' · Open</span>' +
        '</button>';
    });
    html += '</div>';
  }

  if (sourceHits.length > 0 || singleYtHits.length > 0) {
    html +=
      '<div class="search-result-head"><span class="search-result-title">YouTube Streams · ' + (sourceHits.length + singleYtHits.length) + '</span></div>' +
      '<div class="playlist-options" style="max-height:none;margin-bottom:0;">';
    sourceHits.forEach((src) => {
      const srcTracks = ytTracks.filter((t) => t.youtubeSourceId === src.id);
      const hits = srcTracks.filter(trackHit).length;
      html +=
        '<button type="button" class="playlist-option search-row" data-search-yt-source="' + escapeHtml(src.id) + '">' +
          '<span class="search-row-main"><svg class="ico ico-sm" aria-hidden="true"><use href="#i-youtube"/></svg>' + escapeHtml(src.title || 'YouTube Playlist') + '</span>' +
          '<span class="search-row-meta">' + countLabel(srcTracks.length, 'track') +
            (matches(src.title) ? '' : ' · ' + hits + ' matching') + ' · Open</span>' +
        '</button>';
    });
    singleYtHits.forEach((t) => {
      html +=
        '<button type="button" class="playlist-option search-row" data-search-yt-video="' + escapeHtml(t.id) + '">' +
          '<span class="search-row-main"><svg class="ico ico-sm" aria-hidden="true"><use href="#i-youtube"/></svg>' + escapeHtml(t.title || 'YouTube Video') + '</span>' +
          '<span class="search-row-meta">Single video · Open</span>' +
        '</button>';
    });
    html += '</div>';
  }

  container.innerHTML = html;

  const playAll = container.querySelector('#searchPlayAllBtn');
  if (playAll && trackHits.length > 0) {
    playAll.addEventListener('click', () => playFromContext(trackHits[0].id, trackHits.map((t) => t.id)));
  }
  container.querySelectorAll('[data-search-playlist]').forEach((btn) => {
    btn.addEventListener('click', () => openSearchPlaylist(btn.dataset.searchPlaylist));
  });
  container.querySelectorAll('[data-search-yt-source]').forEach((btn) => {
    btn.addEventListener('click', () => openSearchYouTubeSource(btn.dataset.searchYtSource));
  });
  container.querySelectorAll('[data-search-yt-video]').forEach((btn) => {
    btn.addEventListener('click', () => openSearchYouTubeSource(null));
  });

  attachTrackRowListeners(container, trackHits);
}

function renderContent() {
  const container = $('content');
  const showFocus = state.view === 'focus' && !(state.search && state.search.trim());
  // Leaving Focus view must not leave its countdown interval running on detached DOM.
  if (!showFocus && state.focusTimer) {
    clearInterval(state.focusTimer);
    state.focusTimer = null;
  }
  if (showFocus) {
    enterFocusImmersive();
  } else {
    focusLastNonFocusView = state.view;
    focusLastNonFocusPlaylistId = state.currentPlaylistId;
    exitFocusImmersive();
  }
  if (state.search && state.search.trim()) {
    renderSearchResults(container);
  } else if (state.view === 'library') renderLibraryView(container);
  else if (state.view === 'youtube') renderYouTubeView(container);
  else if (state.view === 'playlists') {
    if (state.currentPlaylistId) renderPlaylistView(container, state.currentPlaylistId);
    else renderPlaylistsListView(container);
  } else if (showFocus) {
    renderFocusView(container);
  }
  ArtColors.hydrate(container);
}

function renderSidebar() {
  const container = $('sidebarPlaylists');
  const playlists = Array.from(state.playlists.values())
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const ytPlaylists = getYouTubePlaylistEntries();

  if (playlists.length === 0 && ytPlaylists.length === 0) {
    container.innerHTML = '<div style="padding:6px 10px;color:#52525b;font-size:12px;">No playlists yet</div>';
    return;
  }

  const activeYtSourceId = state.youtubeSourceId && ytPlaylists.some((entry) => entry.source.id === state.youtubeSourceId)
    ? state.youtubeSourceId
    : (ytPlaylists[0] ? ytPlaylists[0].source.id : null);

  let html = '';
  playlists.forEach((pl) => {
    const active = state.view === 'playlists' && state.currentPlaylistId === pl.id ? ' active' : '';
    html +=
      '<button class="playlist-btn' + active + '" data-playlist-id="' + escapeHtml(pl.id) + '">' +
        '<svg class="ico ico-sm"><use href="#i-playlist"/></svg>' +
        '<span class="playlist-btn-label">' + escapeHtml(pl.name) + '</span>' +
      '</button>';
  });
  if (ytPlaylists.length > 0) {
    if (playlists.length > 0) html += '<div class="sidebar-sublabel">YouTube playlists</div>';
    ytPlaylists.forEach(({ source }) => {
      const title = source.title || 'YouTube Playlist';
      const active = state.view === 'youtube' && activeYtSourceId === source.id ? ' active' : '';
      html +=
        '<button class="playlist-btn yt-playlist-btn' + active + '" data-yt-source-id="' + escapeHtml(source.id) + '" title="' + escapeHtml(title) + '">' +
          '<svg class="ico ico-sm" aria-hidden="true"><use href="#i-youtube"/></svg>' +
          '<span class="playlist-btn-label">' + escapeHtml(title) + '</span>' +
        '</button>';
    });
  }
  container.innerHTML = html;

  container.querySelectorAll('[data-playlist-id]').forEach((btn) => {
    btn.addEventListener('click', () => openPlaylist(btn.dataset.playlistId));
  });
  container.querySelectorAll('[data-yt-source-id]').forEach((btn) => {
    btn.addEventListener('click', () => showYouTubeSource(btn.dataset.ytSourceId));
  });
}

function openPlaylist(playlistId) {
  if (state.search) setSearchQuery('');
  if (state.selectionMode) {
    state.selectionMode = false;
    state.selectedTrackIds.clear();
  }
  state.view = 'playlists';
  state.currentPlaylistId = playlistId;
  document.querySelectorAll('.nav-btn, .mobile-nav-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === 'playlists');
  });
  renderSidebar();
  renderContent();
}
