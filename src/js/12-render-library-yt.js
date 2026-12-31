'use strict';

function renderLibraryView(container) {
  const all = getLibraryTracks();
  let filteredByType = all;
  if (state.libraryFilter === 'local') filteredByType = all.filter((t) => t.type === 'local');
  else if (state.libraryFilter === 'youtube') filteredByType = all.filter((t) => t.type === 'youtube');

  const filtered = sortTracksForLibrary(filterTracks(filteredByType), state.librarySort);
  const importing = isImporting('local');

  // Drop selections that no longer exist in the library.
  if (state.selectedTrackIds.size > 0) {
    for (const id of Array.from(state.selectedTrackIds)) {
      const t = state.tracks.get(id);
      if (!t || !isLibraryTrack(t)) state.selectedTrackIds.delete(id);
    }
  }

  const sortOptions = [
    ['added', 'Recently added'],
    ['title', 'Title A–Z'],
    ['artist', 'Artist'],
    ['duration', 'Longest first'],
    ['played', 'Most played'],
  ].map(([val, label]) =>
    '<option value="' + val + '"' + (state.librarySort === val ? ' selected' : '') + '>' + label + '</option>'
  ).join('');

  let html =
    '<div class="page-header">' +
      '<div>' +
        '<div class="page-title">Library</div>' +
        '<div class="page-subtitle">' + countLabel(all.length, 'total track', 'total tracks') +
          (state.selectionMode && state.selectedTrackIds.size ? ' · ' + state.selectedTrackIds.size + ' selected' : '') +
        '</div>' +
      '</div>' +
      (!state.selectionMode && filtered.length > 0
        ? '<button class="btn-primary" id="playAllBtn"><svg class="ico ico-sm"><use href="#i-play"/></svg> Play All</button>'
        : '') +
    '</div>' +
    '<div id="continueSection" class="continue-section" style="display:none"></div>' +
    '<div class="library-toolbar">' +
      '<div class="filter-bar" style="margin-bottom:0">' +
        '<button class="filter-pill' + (state.libraryFilter === 'all' ? ' active' : '') + '" data-filter="all">All</button>' +
        '<button class="filter-pill' + (state.libraryFilter === 'local' ? ' active' : '') + '" data-filter="local">Local Files</button>' +
        '<button class="filter-pill' + (state.libraryFilter === 'youtube' ? ' active' : '') + '" data-filter="youtube">YouTube</button>' +
      '</div>' +
      '<div class="sort-wrap">' +
        '<label for="librarySort">Sort</label>' +
        '<select id="librarySort" class="sort-select" aria-label="Sort library">' + sortOptions + '</select>' +
      '</div>' +
      (all.length > 0
        ? (state.selectionMode
            ? '<button class="btn-ghost btn-sm" id="selectionDoneBtn" type="button">Done</button>'
            : '<button class="btn-ghost btn-sm" id="selectionStartBtn" type="button"><svg class="ico ico-sm" aria-hidden="true"><use href="#i-check"/></svg> Select</button>')
        : '') +
    '</div>';

  if (state.selectionMode) {
    html +=
      '<div class="selection-bar" role="region" aria-label="Batch actions">' +
        '<span class="selection-count" data-sel-count>' + state.selectedTrackIds.size + ' selected</span>' +
        '<button type="button" class="btn-ghost" data-sel-act="all">Select all</button>' +
        '<button type="button" class="btn-ghost" data-sel-act="queue">Add to queue</button>' +
        '<button type="button" class="btn-ghost" data-sel-act="playlist">Add to playlist</button>' +
        '<button type="button" class="btn-primary" data-sel-act="play">Play</button>' +
        '<button type="button" class="btn-ghost danger" data-sel-act="remove">Remove</button>' +
        '<button type="button" class="btn-ghost" data-sel-act="cancel">Cancel</button>' +
      '</div>';
  }

  if (all.length === 0 && !importing) {
    html +=
      '<div class="empty">' +
        '<div class="empty-ico"><svg class="ico ico-lg"><use href="#i-music"/></svg></div>' +
        '<div class="empty-title">Your library is empty</div>' +
        '<div class="empty-sub">Drop audio files anywhere or add a YouTube video by URL. YouTube playlists live in YouTube Streams.</div>' +
        '<button class="btn-primary" id="emptyAddSongsBtn"><svg class="ico ico-sm"><use href="#i-upload"/></svg> Add Songs</button>' +
      '</div>';
  } else if (filtered.length === 0 && !importing) {
    html +=
      '<div class="empty">' +
        '<div class="empty-ico"><svg class="ico ico-lg"><use href="#i-search"/></svg></div>' +
        '<div class="empty-title">No matching tracks</div>' +
        '<div class="empty-sub">Try a different search or filter.</div>' +
      '</div>';
  } else {
    if (filtered.length > 0) {
      html += '<div class="track-list">';
      filtered.forEach((t) => { html += renderTrackRowHtml(t); });
      html += '</div>';
    }
    if (importing) html += renderSkeletonRowsHtml(3);
  }

  container.innerHTML = html;

  container.querySelectorAll('.filter-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      state.libraryFilter = pill.dataset.filter;
      renderContent();
    });
  });

  const sortSelect = container.querySelector('#librarySort');
  if (sortSelect) {
    sortSelect.addEventListener('change', () => {
      const val = sortSelect.value;
      if (!['added', 'title', 'artist', 'duration', 'played'].includes(val)) return;
      state.librarySort = val;
      saveSetting('librarySort', val);
      renderContent();
      const again = document.querySelector('#librarySort');
      if (again) again.focus();
    });
  }

  const startSelBtn = container.querySelector('#selectionStartBtn');
  if (startSelBtn) {
    startSelBtn.addEventListener('click', () => {
      state.selectionMode = true;
      state.selectedTrackIds.clear();
      renderContent();
    });
  }
  const doneSelBtn = container.querySelector('#selectionDoneBtn');
  if (doneSelBtn) doneSelBtn.addEventListener('click', exitSelectionMode);

  const selBar = container.querySelector('.selection-bar');
  if (selBar) {
    selBar.querySelectorAll('[data-sel-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.selAct;
        if (act === 'cancel') { exitSelectionMode(); return; }
        if (act === 'all') {
          const rows = Array.from(container.querySelectorAll('.track-row[data-track-id]'));
          const allSelected = rows.length > 0 && rows.every((r) => state.selectedTrackIds.has(r.dataset.trackId));
          setSelectedInView(!allSelected);
          return;
        }
        const ids = getSelectedTrackIdsInView();
        if (ids.length === 0) return;
        if (act === 'play') {
          const first = state.tracks.get(ids[0]);
          if (first) playFromContext(first.id, ids);
          state.selectionMode = false;
          state.selectedTrackIds.clear();
          renderContent();
        } else if (act === 'queue') {
          addTracksToQueue(ids);
        } else if (act === 'playlist') {
          showAddToPlaylistModal(ids);
        } else if (act === 'remove') {
          removeTracks(ids);
        }
      });
    });
  }

  const playAllBtn = container.querySelector('#playAllBtn');
  if (playAllBtn && filtered.length > 0) {
    playAllBtn.addEventListener('click', () => {
      playFromContext(filtered[0].id, filtered.map((t) => t.id));
    });
  }
  const emptyAdd = container.querySelector('#emptyAddSongsBtn');
  if (emptyAdd) emptyAdd.addEventListener('click', triggerFilePicker);

  attachTrackRowListeners(container, filtered);
  refreshContinueStrip();
  if (state.selectionMode) updateSelectionBar();
}

function renderYouTubeView(container) {
  const all = getYouTubeTracks();
  const filtered = filterTracks(all);
  const searching = !!(state.search && state.search.trim());

  let html =
    '<div class="page-header">' +
      '<div>' +
        '<div class="page-title">YouTube Streams</div>' +
        '<div class="page-subtitle">' + countLabel(all.length, 'stream') +
          (state.youtubeSources.size ? ' · ' + countLabel(state.youtubeSources.size, 'playlist') : '') +
        '</div>' +
      '</div>' +
      '<button class="btn-primary" id="ytHeaderAddBtn"><svg class="ico ico-sm"><use href="#i-plus"/></svg> Add URL</button>' +
    '</div>';

  if (all.length === 0) {
    if (isImporting('youtube')) {
      html +=
        '<div class="section-head"><div class="section-title">Loading YouTube playlist…</div></div>' +
        renderSkeletonRowsHtml(5);
      container.innerHTML = html;
      container.querySelector('#ytHeaderAddBtn').addEventListener('click', showAddYouTubeModal);
      return;
    }
    html +=
      '<div class="empty">' +
        '<div class="empty-ico"><svg class="ico ico-lg"><use href="#i-youtube"/></svg></div>' +
        '<div class="empty-title">No YouTube streams yet</div>' +
        '<div class="empty-sub">Paste any YouTube playlist or video URL — no API key needed.</div>' +
        '<button class="btn-primary" id="emptyAddYtBtn"><svg class="ico ico-sm"><use href="#i-plus"/></svg> Add YouTube URL</button>' +
      '</div>';
    container.innerHTML = html;
    container.querySelector('#ytHeaderAddBtn').addEventListener('click', showAddYouTubeModal);
    container.querySelector('#emptyAddYtBtn').addEventListener('click', showAddYouTubeModal);
    return;
  }

  const sources = Array.from(state.youtubeSources.values())
    .filter((src) => all.some((t) => t.youtubeSourceId === src.id));

  const contextTracks = [];
  let selected = null;

  if (sources.length > 0) {
    selected = sources.find((s) => s.id === state.youtubeSourceId) || sources[0];
    if (searching) {
      const matchesFor = (src) => all.some((t) => t.youtubeSourceId === src.id && filterTracks([t]).length > 0);
      if (!selected || !matchesFor(selected)) {
        const withMatch = sources.find(matchesFor);
        if (withMatch) selected = withMatch;
      }
    }
    state.youtubeSourceId = selected.id;

    // Banner rail: one card per YouTube playlist
    html += '<div class="yt-rail" role="group" aria-label="YouTube playlists">';
    sources.forEach((src) => {
      const srcTracks = all.filter((t) => t.youtubeSourceId === src.id);
      const matchCount = searching ? srcTracks.filter((t) => filterTracks([t]).length > 0).length : srcTracks.length;
      const thumbUrl = safeArtUrl(src.thumbnail, src.videoIds && src.videoIds[0] ? ytThumbUrl(src.videoIds[0]) : '');
      const isActive = src.id === selected.id;
      const fallback = '<div class="thumb-fallback">' + escapeHtml(getInitials(src.title || 'YT')) + '</div>';
      const thumbInner = thumbUrl
        ? '<img src="' + escapeHtml(thumbUrl) + '" alt="" loading="lazy" data-thumb-fallback />' + fallback
        : fallback;
      const metaText = searching
        ? matchCount + ' match' + (matchCount === 1 ? '' : 'es')
        : countLabel(srcTracks.length, 'track');
      html +=
        '<div class="yt-rail-card has-art-fill' + (isActive ? ' active' : '') + '" role="button" tabindex="0" ' +
          'aria-pressed="' + (isActive ? 'true' : 'false') + '" data-source-id="' + escapeHtml(src.id) + '" ' +
          artAttrs(thumbUrl, src.title || 'YouTube Playlist') + '>' +
          '<span class="yt-rail-thumb">' + thumbInner + '</span>' +
          '<span class="yt-rail-info">' +
            '<span class="yt-rail-title">' + escapeHtml(src.title || 'YouTube Playlist') + '</span>' +
            '<span class="yt-rail-meta">' + metaText + '</span>' +
          '</span>' +
        '</div>';
    });
    html += '</div>';

    // Hero for the selected playlist
    const srcTracks = all.filter((t) => t.youtubeSourceId === selected.id);
    const matchingTracks = filterTracks(srcTracks);
    const totalDur = srcTracks.reduce((acc, t) => acc + (t.duration || 0), 0);
    const firstThumb = safeArtUrl(selected.thumbnail, selected.videoIds && selected.videoIds[0] ? ytThumbUrl(selected.videoIds[0]) : '');
    const artImg = firstThumb ? '<img src="' + escapeHtml(firstThumb) + '" alt="" data-thumb-fallback />' : '';
    const actions =
      '<button class="btn-primary" id="ytPlaySourceBtn"><svg class="ico ico-sm"><use href="#i-play"/></svg> Play All</button>' +
      (matchingTracks.length > 1
        ? '<button class="btn-ghost" id="ytShuffleSourceBtn"><svg class="ico ico-sm"><use href="#i-shuffle"/></svg> Shuffle</button>'
        : '') +
      '<button class="btn-ghost" id="ytRemoveSourceBtn" title="Remove playlist"><svg class="ico ico-sm"><use href="#i-trash"/></svg> Remove</button>';

    html += renderHeroBannerHtml({
      kicker: 'YouTube Playlist',
      title: selected.title || 'YouTube Playlist',
      chipsHtml: heroChipsHtml(srcTracks.length, totalDur, 'YouTube'),
      artHtml: artImg,
      singleArt: true,
      bgUrl: firstThumb,
      paletteSrc: firstThumb,
      actionsHtml: actions,
    });

    if (matchingTracks.length > 0) {
      html += '<div class="track-list" style="margin-bottom:26px;">';
      matchingTracks.forEach((t) => { html += renderTrackRowHtml(t); contextTracks.push(t); });
      html += '</div>';
    } else {
      html += '<div class="inline-empty">No tracks in this playlist match your search.</div>';
    }
  }

  // Single videos (not part of any playlist)
  const singles = filtered.filter((t) => !t.youtubeSourceId);
  if (singles.length > 0) {
    html += '<div class="section-head"><div class="section-title">Single Videos</div></div>';
    html += '<div class="track-list">';
    singles.forEach((t) => { html += renderTrackRowHtml(t); contextTracks.push(t); });
    html += '</div>';
  }

  if (isImporting('youtube')) {
    html += '<div class="section-head"><div class="section-title">Loading playlist…</div></div>' + renderSkeletonRowsHtml(3);
  }

  container.innerHTML = html;
  container.querySelector('#ytHeaderAddBtn').addEventListener('click', showAddYouTubeModal);

  container.querySelectorAll('.yt-rail-card').forEach((card) => {
    const select = () => {
      const id = card.dataset.sourceId;
      if (!id || state.youtubeSourceId === id) return;
      state.youtubeSourceId = id;
      renderContent();
      const scroller = document.querySelector('.main');
      if (scroller) scroller.scrollTo({ top: 0, behavior: 'smooth' });
    };
    card.addEventListener('click', select);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(); }
    });
  });

  const playSrcBtn = container.querySelector('#ytPlaySourceBtn');
  if (playSrcBtn && selected) {
    playSrcBtn.addEventListener('click', () => {
      const list = filterTracks(all.filter((t) => t.youtubeSourceId === selected.id));
      if (list.length > 0) playFromContext(list[0].id, list.map((t) => t.id));
    });
  }
  const shuffleSrcBtn = container.querySelector('#ytShuffleSourceBtn');
  if (shuffleSrcBtn && selected) {
    shuffleSrcBtn.addEventListener('click', () => {
      const list = filterTracks(all.filter((t) => t.youtubeSourceId === selected.id));
      shuffleAndPlay(list.map((t) => t.id));
    });
  }
  const removeSrcBtn = container.querySelector('#ytRemoveSourceBtn');
  if (removeSrcBtn && selected) {
    removeSrcBtn.addEventListener('click', () => removeYouTubeSource(selected.id));
  }

  attachTrackRowListeners(container, contextTracks);
}
