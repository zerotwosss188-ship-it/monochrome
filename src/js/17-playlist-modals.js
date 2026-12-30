'use strict';

async function addTracksToPlaylist(playlistId, trackIds) {
  const pl = state.playlists.get(playlistId);
  if (!pl) return;
  const ids = (Array.isArray(trackIds) ? trackIds : [trackIds]).filter((id) => state.tracks.has(id));
  if (ids.length === 0) return;
  const fresh = ids.filter((id) => !pl.trackIds.includes(id));
  if (fresh.length === 0) {
    toast('Already in "' + pl.name + '"');
    return;
  }
  pl.trackIds.push(...fresh);
  await savePlaylist(pl);
  const skipped = ids.length - fresh.length;
  toast('Added ' + fresh.length + ' track' + (fresh.length === 1 ? '' : 's') + ' to "' + pl.name + '"' +
    (skipped > 0 ? ' · ' + skipped + ' already there' : ''));
  if (state.currentPlaylistId === playlistId) renderContent();
}

function showAddToPlaylistModal(trackIds) {
  const ids = (Array.isArray(trackIds) ? trackIds : [trackIds]).filter((id) => state.tracks.has(id));
  if (ids.length === 0) return;
  const list = Array.from(state.playlists.values())
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  if (list.length === 0) {
    // No playlists yet: offer to create one without a dead end.
    showPromptModal({
      title: 'New Playlist',
      label: 'Playlist name',
      placeholder: 'e.g. Late Night',
      confirmLabel: 'Create & add',
      validate: (v) => (Array.from(state.playlists.values()).some((p) => p.name.toLowerCase() === v.toLowerCase())
        ? 'A playlist with that name already exists.' : ''),
      onSubmit: async (name) => {
        const pl = await createPlaylist(name);
        await addTracksToPlaylist(pl.id, ids);
        if (state.view === 'playlists') renderContent();
      },
    });
    return;
  }
  let bodyHtml =
    '<p style="margin:0 0 10px;font-size:13px;color:var(--text-secondary);">' +
      (ids.length > 1 ? 'Add ' + ids.length + ' tracks to:' : 'Add to:') +
    '</p>' +
    '<div class="playlist-options">';
  list.forEach((pl) => {
    bodyHtml +=
      '<button type="button" class="playlist-option" data-pl-id="' + escapeHtml(pl.id) + '">' +
        escapeHtml(pl.name) +
      '</button>';
  });
  bodyHtml += '</div>';
  openModal({
    title: ids.length > 1 ? 'Add Tracks to Playlist' : 'Add to Playlist',
    bodyHtml,
    actionsHtml: '<button type="button" class="btn-ghost" data-modal-close>Cancel</button>',
    onMount: (m) => {
      m.modal.querySelectorAll('.playlist-option').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const pid = btn.dataset.plId;
          m.close();
          await addTracksToPlaylist(pid, ids);
        });
      });
    },
  });
}

function promptNewPlaylist() {
  showPromptModal({
    title: 'New Playlist',
    label: 'Playlist name',
    placeholder: 'e.g. Late Night Drive',
    confirmLabel: 'Create',
    validate: (v) => (Array.from(state.playlists.values()).some((p) => p.name.toLowerCase() === v.toLowerCase())
      ? 'A playlist with that name already exists.' : ''),
    onSubmit: async (name) => {
      await createPlaylist(name);
      toast('Playlist created');
      if (state.view === 'playlists' && !state.currentPlaylistId) renderContent();
    },
  });
}

function promptRenamePlaylist(pl) {
  showPromptModal({
    title: 'Rename Playlist',
    label: 'Playlist name',
    value: pl.name,
    confirmLabel: 'Rename',
    validate: (v) => (Array.from(state.playlists.values()).some((p) => p.id !== pl.id && p.name.toLowerCase() === v.toLowerCase())
      ? 'A playlist with that name already exists.' : ''),
    onSubmit: async (name) => {
      pl.name = name;
      await savePlaylist(pl);
      renderSidebar();
      renderContent();
      toast('Playlist renamed');
    },
  });
}
