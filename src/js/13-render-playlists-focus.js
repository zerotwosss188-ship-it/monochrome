'use strict';

function renderPlaylistsListView(container) {
  const playlists = Array.from(state.playlists.values())
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const ytPlaylists = getYouTubePlaylistEntries();

  let html =
    '<div class="page-header">' +
      '<div>' +
        '<div class="page-title">Playlists</div>' +
        '<div class="page-subtitle">' + countLabel(playlists.length + ytPlaylists.length, 'playlist') + '</div>' +
      '</div>' +
      '<button class="btn-primary" id="newPlHeaderBtn"><svg class="ico ico-sm"><use href="#i-plus"/></svg> New Playlist</button>' +
    '</div>';

  if (playlists.length === 0 && ytPlaylists.length === 0) {
    html +=
      '<div class="empty">' +
        '<div class="empty-ico"><svg class="ico ico-lg"><use href="#i-playlist"/></svg></div>' +
        '<div class="empty-title">No playlists yet</div>' +
        '<div class="empty-sub">Group local tracks and YouTube streams into custom playlists.</div>' +
        '<button class="btn-primary" id="emptyNewPlaylistBtn"><svg class="ico ico-sm"><use href="#i-plus"/></svg> Create Playlist</button>' +
      '</div>';
    container.innerHTML = html;
    container.querySelector('#newPlHeaderBtn').addEventListener('click', promptNewPlaylist);
    container.querySelector('#emptyNewPlaylistBtn').addEventListener('click', promptNewPlaylist);
    return;
  }

  if (ytPlaylists.length > 0 && playlists.length > 0) {
    html += '<div class="section-head"><div class="section-title">Your Playlists</div></div>';
  }

  playlists.forEach((pl) => {
    const tracks = pl.trackIds.map((id) => state.tracks.get(id)).filter(Boolean);
    let mosaic = '';
    if (tracks.length === 0) {
      mosaic = '<div class="thumb-fallback" style="grid-column:1/-1;grid-row:1/-1"><svg class="ico"><use href="#i-playlist"/></svg></div>';
    } else {
      for (let i = 0; i < 4; i++) {
        const t = tracks[i];
        if (t) {
          mosaic += renderThumbHtml(t);
        } else {
          mosaic += '<div style="background:#141416"></div>';
        }
      }
    }

    const totalDur = tracks.reduce((acc, t) => acc + (t.duration || 0), 0);
    const firstArtTrack = tracks.find((t) => getTrackArtUrl(t));
    const artUrl = firstArtTrack ? getTrackArtUrl(firstArtTrack) : '';

    html +=
      '<div class="yt-source-card has-art-fill" role="button" tabindex="0" data-open-pl="' + escapeHtml(pl.id) + '" ' +
        'aria-label="Open playlist ' + escapeHtml(pl.name) + '" ' +
        artAttrs(artUrl, pl.name, 'cursor:pointer;') + '>' +
        '<div class="hero-art" style="width:64px;height:64px;border-radius:6px;">' + mosaic + '</div>' +
        '<div class="yt-source-info">' +
          '<div class="yt-source-title">' + escapeHtml(pl.name) + '</div>' +
          '<div class="yt-source-meta">' + countLabel(tracks.length, 'track') +
            (totalDur > 0 ? ' · ' + formatTime(totalDur) : '') +
          '</div>' +
        '</div>' +
        '<div class="yt-source-actions">' +
          '<button class="icon-btn" data-delete-pl="' + escapeHtml(pl.id) + '" title="Delete playlist">' +
            '<svg class="ico ico-sm"><use href="#i-trash"/></svg>' +
          '</button>' +
        '</div>' +
      '</div>';
  });

  if (ytPlaylists.length > 0) {
    html +=
      '<div class="section-head"' + (playlists.length > 0 ? ' style="margin-top:24px;"' : '') + '>' +
        '<div class="section-title">YouTube Playlists</div>' +
        '<div class="section-sub">Imported in YouTube Streams</div>' +
      '</div>';
    ytPlaylists.forEach(({ source, tracks }) => {
      const title = source.title || 'YouTube Playlist';
      let mosaic = '';
      for (let i = 0; i < 4; i++) {
        const t = tracks[i];
        if (t) mosaic += renderThumbHtml(t);
        else mosaic += '<div style="background:#141416"></div>';
      }
      const totalDur = tracks.reduce((acc, t) => acc + (t.duration || 0), 0);
      const firstArtTrack = tracks.find((t) => getTrackArtUrl(t));
      const fallbackArt = source.videoIds && source.videoIds[0] ? ytThumbUrl(source.videoIds[0]) : '';
      const artUrl = firstArtTrack
        ? getTrackArtUrl(firstArtTrack)
        : safeArtUrl(source.thumbnail, fallbackArt);
      html +=
        '<div class="yt-source-card has-art-fill" role="button" tabindex="0" ' +
          'data-open-yt-source="' + escapeHtml(source.id) + '" ' +
          'aria-label="Open YouTube playlist ' + escapeHtml(title) + ' in YouTube Streams" ' +
          artAttrs(artUrl, title, 'cursor:pointer;') + '>' +
          '<div class="hero-art" style="width:64px;height:64px;border-radius:6px;">' + mosaic + '</div>' +
          '<div class="yt-source-info">' +
            '<div class="yt-source-title">' + escapeHtml(title) + '</div>' +
            '<div class="yt-source-meta">YouTube playlist · ' + countLabel(tracks.length, 'track') +
              (totalDur > 0 ? ' · ' + formatTime(totalDur) : '') +
            '</div>' +
          '</div>' +
          '<div class="yt-source-actions">' +
            '<button type="button" class="btn-ghost btn-sm" data-open-yt-source-btn="' + escapeHtml(source.id) + '">' +
              '<svg class="ico ico-sm" aria-hidden="true"><use href="#i-youtube"/></svg> Open' +
            '</button>' +
          '</div>' +
        '</div>';
    });
  }

  container.innerHTML = html;
  container.querySelector('#newPlHeaderBtn').addEventListener('click', promptNewPlaylist);

  container.querySelectorAll('[data-open-pl]').forEach((card) => {
    const open = () => openPlaylist(card.dataset.openPl);
    card.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      open();
    });
    card.addEventListener('keydown', (e) => {
      if (e.target !== card) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
    });
  });

  container.querySelectorAll('[data-open-yt-source]').forEach((card) => {
    const open = () => showYouTubeSource(card.dataset.openYtSource);
    card.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      open();
    });
    card.addEventListener('keydown', (e) => {
      if (e.target !== card) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
    });
  });

  container.querySelectorAll('[data-open-yt-source-btn]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      showYouTubeSource(btn.dataset.openYtSourceBtn);
    });
  });

  container.querySelectorAll('[data-delete-pl]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const pid = btn.dataset.deletePl;
      const pl = state.playlists.get(pid);
      if (!pl) return;
      state.playlists.delete(pid);
      try { await idbDelete(state.db, 'playlists', pid); } catch (err) {}
      if (state.currentPlaylistId === pid) state.currentPlaylistId = null;
      renderSidebar();
      renderContent();
      toast('Deleted playlist "' + pl.name + '"', undefined, {
        actionLabel: 'Undo',
        duration: 7000,
        onAction: async () => {
          state.playlists.set(pl.id, pl);
          await savePlaylist(pl);
          renderSidebar();
          if (state.view === 'playlists' || state.search) renderContent();
          toast('Restored playlist "' + pl.name + '"');
        },
      });
    });
  });
}

function renderPlaylistView(container, playlistId) {
  const pl = state.playlists.get(playlistId);
  if (!pl) {
    container.innerHTML = '<div class="empty"><div class="empty-title">Playlist not found</div></div>';
    return;
  }

  const tracks = pl.trackIds.map((id) => state.tracks.get(id)).filter(Boolean);
  const filtered = filterTracks(tracks);
  const totalDur = tracks.reduce((acc, t) => acc + (t.duration || 0), 0);

  // 2x2 mosaic
  let mosaic = '';
  if (tracks.length === 0) {
    mosaic = '<div class="thumb-fallback" style="grid-column:1/-1;grid-row:1/-1"><svg class="ico ico-lg"><use href="#i-playlist"/></svg></div>';
  } else {
    for (let i = 0; i < 4; i++) {
      const t = tracks[i];
      if (t) mosaic += renderThumbHtml(t);
      else mosaic += '<div style="background:#141416"></div>';
    }
  }

  const firstArtTrack = tracks.find((t) => getTrackArtUrl(t));
  const artUrl = firstArtTrack ? getTrackArtUrl(firstArtTrack) : '';
  const kinds = new Set(tracks.map((t) => t.type));
  const sourceLabel = tracks.length === 0
    ? ''
    : (kinds.size > 1 ? 'Mixed sources' : (kinds.has('youtube') ? 'YouTube' : 'Local Files'));

  let actionsHtml = '';
  if (filtered.length > 0) {
    actionsHtml += '<button class="btn-primary" id="playAllBtn"><svg class="ico ico-sm"><use href="#i-play"/></svg> Play All</button>';
  }
  if (filtered.length > 1) {
    actionsHtml += '<button class="btn-ghost" id="shufflePlaylistBtn"><svg class="ico ico-sm"><use href="#i-shuffle"/></svg> Shuffle</button>';
  }
  actionsHtml +=
    '<button class="btn-ghost" id="backToPlaylistsBtn"><svg class="ico ico-sm"><use href="#i-back"/></svg> Back</button>' +
    '<button class="btn-ghost" id="renamePlaylistBtn"><svg class="ico ico-sm"><use href="#i-edit"/></svg> Rename</button>';

  let html = renderHeroBannerHtml({
    kicker: 'Playlist',
    title: pl.name,
    chipsHtml: heroChipsHtml(tracks.length, totalDur, sourceLabel),
    artHtml: mosaic,
    singleArt: false,
    bgUrl: artUrl,
    paletteSrc: artUrl,
    actionsHtml: actionsHtml,
  });

  if (tracks.length === 0) {
    html +=
      '<div class="empty">' +
        '<div class="empty-title">This playlist is empty</div>' +
        '<div class="empty-sub">Use the + button on any track in your Library or YouTube Streams to add it here.</div>' +
      '</div>';
  } else if (filtered.length === 0) {
    html +=
      '<div class="empty">' +
        '<div class="empty-title">No matching tracks</div>' +
      '</div>';
  } else {
    html += '<div class="track-list">';
    filtered.forEach((t) => { html += renderTrackRowHtml(t); });
    html += '</div>';
  }

  container.innerHTML = html;

  container.querySelector('#backToPlaylistsBtn').addEventListener('click', () => {
    state.currentPlaylistId = null;
    renderContent();
  });

  container.querySelector('#renamePlaylistBtn').addEventListener('click', () => promptRenamePlaylist(pl));

  const playAllBtn = container.querySelector('#playAllBtn');
  if (playAllBtn && filtered.length > 0) {
    playAllBtn.addEventListener('click', () => {
      playFromContext(filtered[0].id, filtered.map((t) => t.id));
    });
  }

  const shufflePlaylistBtn = container.querySelector('#shufflePlaylistBtn');
  if (shufflePlaylistBtn) {
    shufflePlaylistBtn.addEventListener('click', () => {
      shuffleAndPlay(filtered.map((t) => t.id));
    });
  }

  attachTrackRowListeners(container, filtered, {
    onRemove: (trackId) => removeTrackFromPlaylist(playlistId, trackId),
  });
}

function buildFocusArtHtml(track) {
  if (track && track.type === 'youtube' && track.videoId) {
    const focusArt = safeArtUrl(track.thumbnail, ytThumbUrl(track.videoId));
    if (focusArt) {
      return (
        '<img src="' + escapeHtml(focusArt) + '" alt="" data-thumb-fallback />' +
        '<div class="thumb-fallback" style="display:none">' + escapeHtml(getInitials(track.title)) + '</div>'
      );
    }
  }
  if (track) {
    return '<div class="thumb-fallback">' + escapeHtml(getInitials(track.title)) + '</div>';
  }
  return '<svg class="ico ico-lg"><use href="#i-focus"/></svg>';
}

function updateFocusViewTrack(track) {
  const view = document.getElementById('focusView');
  if (!view) return;
  const art = view.querySelector('.focus-art');
  if (art) art.innerHTML = buildFocusArtHtml(track);
  const title = view.querySelector('.focus-track-title');
  if (title) title.textContent = track ? (track.title || 'Untitled') : 'No track playing';
  const artist = view.querySelector('.focus-track-artist');
  if (artist) {
    artist.textContent = track
      ? (track.artist || (track.type === 'youtube' ? 'YouTube' : 'Local File'))
      : 'Choose a track to pair with your focus session';
  }
}

function renderFocusView(container) {
  const track = getCurrentTrack();

  container.innerHTML =
    '<div class="focus-view" id="focusView">' +
      '<button type="button" class="focus-exit" id="focusExitBtn" aria-label="Exit Focus Mode (Esc)" title="Exit Focus Mode (Esc)">' +
        'Exit Focus <span class="kbd">Esc</span>' +
      '</button>' +
      '<div class="focus-stage">' +
        '<div class="focus-art-wrap">' +
          '<div class="focus-art">' + buildFocusArtHtml(track) + '</div>' +
        '</div>' +
        '<div class="focus-meta">' +
          '<div class="focus-track-title">' + (track ? escapeHtml(track.title || 'Untitled') : 'No track playing') + '</div>' +
          '<div class="focus-track-artist">' +
            (track ? escapeHtml(track.artist || (track.type === 'youtube' ? 'YouTube' : 'Local File')) : 'Choose a track to pair with your focus session') +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="focus-timer-box">' +
        '<div class="timer-digits" id="focusTimerDisplay">25:00</div>' +
        '<div class="focus-presets">' +
          '<button class="preset-btn active" data-mins="25">25:00</button>' +
          '<button class="preset-btn" data-mins="50">50:00</button>' +
          '<button class="preset-btn" data-mins="15">15:00</button>' +
        '</div>' +
        '<div class="focus-controls">' +
          '<button class="btn-primary" id="focusStartBtn">Start</button>' +
          '<button class="btn-ghost" id="focusResetBtn">Reset</button>' +
        '</div>' +
      '</div>' +
    '</div>';

  let totalSeconds = 25 * 60;
  let remaining = totalSeconds;
  let interval = null;

  if (state.focusTimer) {
    clearInterval(state.focusTimer);
    state.focusTimer = null;
  }

  const display = container.querySelector('#focusTimerDisplay');
  const startBtn = container.querySelector('#focusStartBtn');
  const resetBtn = container.querySelector('#focusResetBtn');
  const exitBtn = container.querySelector('#focusExitBtn');
  if (exitBtn) exitBtn.addEventListener('click', leaveFocusMode);

  const updateDisplay = () => {
    const m = Math.floor(remaining / 60);
    const s = remaining % 60;
    display.textContent = String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  };

  container.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      container.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      totalSeconds = parseInt(btn.dataset.mins, 10) * 60;
      remaining = totalSeconds;
      updateDisplay();
    });
  });

  startBtn.addEventListener('click', () => {
    if (interval) {
      clearInterval(interval);
      interval = null;
      state.focusTimer = null;
      startBtn.textContent = 'Start';
    } else {
      startBtn.textContent = 'Pause';
      interval = setInterval(() => {
        if (remaining > 0) {
          remaining--;
          if (AppActivity.isForeground()) updateDisplay();
        } else {
          clearInterval(interval);
          interval = null;
          state.focusTimer = null;
          startBtn.textContent = 'Start';
          toast('Focus session complete');
        }
      }, 1000);
      state.focusTimer = interval;
    }
  });

  resetBtn.addEventListener('click', () => {
    if (interval) clearInterval(interval);
    interval = null;
    state.focusTimer = null;
    remaining = totalSeconds;
    updateDisplay();
    startBtn.textContent = 'Start';
  });

  updateDisplay();
}
