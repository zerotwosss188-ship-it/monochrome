'use strict';

/* ============================================================================
   6. YOUTUBE URL PARSING & PLAYLIST EXPANSION
   ============================================================================ */
function parseYouTubeUrl(url) {
  try {
    const u = new URL(url.trim());

    const host = u.hostname.toLowerCase();
    const allowedHosts = [
      'youtu.be', 'youtube.com', 'www.youtube.com', 'm.youtube.com',
      'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com',
    ];
    if (allowedHosts.includes(host)) {
      if (host === 'youtu.be') {
        const id = u.pathname.slice(1).split('/')[0];
        if (isSafeYouTubeId(id)) return { type: 'video', videoId: id };
      }

      const list = u.searchParams.get('list');
      const v = u.searchParams.get('v');

      if (list && isSafeYouTubeId(list)) return { type: 'playlist', playlistId: list };
      if (v && isSafeYouTubeId(v)) return { type: 'video', videoId: v };

      const embed = u.pathname.match(/\/embed\/([^/?]+)/);
      if (embed && isSafeYouTubeId(embed[1])) return { type: 'video', videoId: embed[1] };
    }

    return null;
  } catch (e) {
    return null;
  }
}

async function fetchPlaylistVideoIds(playlistId) {
  try {
    await loadYouTubeIframeApi();
  } catch (e) {
    throw new Error('YouTube API not available', { cause: e });
  }
  if (!window.YT || !window.YT.Player) {
    throw new Error('YouTube API not available');
  }

  return new Promise((resolve, reject) => {
    let tempPlayer = null;
    let tempDiv = null;
    let settled = false;
    let pollTimer = null;

    const cleanup = () => {
      if (pollTimer) clearInterval(pollTimer);
      try { if (tempPlayer && tempPlayer.destroy) tempPlayer.destroy(); } catch (e) {}
      try {
        if (tempDiv && tempDiv.parentNode) tempDiv.parentNode.removeChild(tempDiv);
      } catch (e) {}
    };

    const finish = (fn, arg) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(arg);
    };

    try {
      tempDiv = document.createElement('div');
      tempDiv.id = 'tempYt_' + Date.now();
      tempDiv.style.cssText =
        'position:absolute;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;';
      document.body.appendChild(tempDiv);

      const playerVars = {
        list: playlistId,
        listType: 'playlist',
        autoplay: 0,
        controls: 0,
        disablekb: 1,
        modestbranding: 1,
        rel: 0,
      };
      const origin = window.location.origin;
      if (origin && origin !== 'null') playerVars.origin = origin;

      tempPlayer = new YT.Player(tempDiv.id, {
        height: '1',
        width: '1',
        playerVars,
        events: {
          onReady: (e) => {
            const player = e.target;
            let cued = false;
            let attempts = 0;

            const check = () => {
              if (settled) return;
              let ids = [];
              try { ids = player.getPlaylist() || []; } catch (err) {}

              if (ids && ids.length > 0) {
                finish(resolve, ids);
                return;
              }

              attempts++;
              if (!cued && attempts >= 4) {
                cued = true;
                try {
                  player.cuePlaylist({
                    list: playlistId,
                    listType: 'playlist',
                    index: 0,
                  });
                } catch (err) {}
              }

              if (attempts >= 30) {
                finish(reject, new Error('Playlist is empty or unavailable'));
              }
            };

            check();
            pollTimer = setInterval(check, 400);
          },
          onStateChange: (e) => {
            if (e.data === 5 || e.data === 1) {
              try {
                const ids = e.target.getPlaylist() || [];
                if (ids.length > 0) finish(resolve, ids);
              } catch (err) {}
            }
          },
          onError: (e) => {
            finish(reject, new Error('YouTube playlist error (' + e.data + ')'));
          },
        },
      });

      setTimeout(() => {
        finish(reject, new Error('Playlist load timed out'));
      }, 20000);
    } catch (e) {
      finish(reject, e);
    }
  });
}

/**
 * Fetch title + author from noembed (best-effort, silent fallback).
 */
async function fetchYouTubeMeta(videoId) {
  if (!isSafeYouTubeId(videoId)) return null;
  try {
    if (MonochromeNative.isDesktop()) {
      const data = await MonochromeNative.fetchYouTubeMetadata('video', videoId);
      if (!data || !data.title) return null;
      return {
        title: String(data.title).trim(),
        author: data.author || 'YouTube',
        thumbnail: ytThumbUrl(videoId),
      };
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(
      'https://noembed.com/embed?url=' +
        encodeURIComponent('https://www.youtube.com/watch?v=' + videoId),
      { signal: controller.signal }
    );
    clearTimeout(timeout);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || !data.title) return null;
    return {
      title: data.title,
      author: data.author_name || 'YouTube',
      thumbnail: ytThumbUrl(videoId),
    };
  } catch (e) {
    return null;
  }
}

async function fetchYouTubePlaylistMeta(playlistId) {
  if (!isSafeYouTubeId(playlistId)) return null;
  try {
    if (MonochromeNative.isDesktop()) {
      const data = await MonochromeNative.fetchYouTubeMetadata('playlist', playlistId);
      if (!data || !data.title) return null;
      return { title: String(data.title).trim(), author: data.author || 'YouTube' };
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(
      'https://www.youtube.com/oembed?url=' +
        encodeURIComponent('https://www.youtube.com/playlist?list=' + playlistId) +
        '&format=json',
      { signal: controller.signal }
    );
    clearTimeout(timeout);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || !data.title) return null;
    return { title: String(data.title).trim(), author: data.author_name || 'YouTube' };
  } catch (e) {
    return null;
  }
}

function fetchPlaylistTitlesInBackground(videoIds, maxCount) {
  const ids = videoIds.slice(0, maxCount || 50);
  const concurrency = 3;
  let cursor = 0;

  async function worker() {
    while (cursor < ids.length) {
      const i = cursor++;
      const videoId = ids[i];
      const meta = await fetchYouTubeMeta(videoId);

      const trackId = 'yt_' + videoId;
      const track = state.tracks.get(trackId);
      if (track) {
        let changed = false;
        if (meta && meta.title) {
          const isPlaceholder =
            track.title.startsWith('Track ') || track.title === 'YouTube Video';
          if (isPlaceholder || track.title !== meta.title) {
            track.title = meta.title;
            track.artist = meta.author;
            track.thumbnail = meta.thumbnail;
            changed = true;
          }
        }
        if (state.currentTrackId === trackId) updatePlayerUI();
        if (changed) {
          await saveTrack(track);
          renderContent();
        }
      }

      await new Promise((r) => setTimeout(r, 140));
    }
  }

  for (let w = 0; w < concurrency; w++) worker();
}
