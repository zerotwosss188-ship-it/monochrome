# Privacy

Monochrome is local-first. The app has no user accounts, no telemetry, no analytics, no crash reporting, no advertising, no cloud sync, and no auto-updater. The developer does not receive your library, playback history, or files.

## What is stored on your device

Monochrome stores the following inside its WebView2 profile on your PC:

- Local audio files you import, as binary blobs in IndexedDB.
- Track metadata (title, artist, duration, thumbnail URL, play count, last played time, resume position), YouTube source details, playlists, and the queue.
- Preferences such as volume, EQ, playback speed, pulse settings, sort order, close-to-tray, and the last known playback state.
- A small artwork color cache in `localStorage`.

The app disables WebView2 general autofill and password saving, and passes browser flags that turn off background networking, component updates, sync, extensions, first-run UI, Chromium's breakpad crash reporter (WebView2 still runs its `crashpad-handler` helper process), translate, optimization hints, media router, autofill server communication, Edge autofill/shopping/wallet extras, and the out-of-process audio service; it also enables Chromium's low-end device mode and caps V8's young-generation heap. It stores no form or password data of its own. The only preference the Rust shell keeps about playback is an in-memory "currently playing" flag used to avoid suspending the hidden window while audio is playing; it is never written to disk.

If you turn on **Settings & more > Desktop & startup > Launch at Windows startup**, Monochrome also stores a single `Monochrome` value under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` in your Windows user profile so Windows can start it minimized to the tray when you sign in. It contains only the path to the installed executable and `--minimized`. Turning the switch off, using **Erase all data**, or uninstalling Monochrome removes that value. Monochrome writes no other registry values.

You can remove this data in the app with **Settings & more > Erase all data**. Uninstalling the app removes the installed program; you can also delete the app's WebView2 data folder under `%LOCALAPPDATA%\com.monochrome.player` if you want to remove any leftover profile data.

Backups you export are plain JSON files saved wherever you choose. They contain library metadata, playlists, and preferences, but not local audio blobs or YouTube audio. Keep them private if your playlists or listening history are sensitive.

## Network requests

Monochrome makes network requests only for YouTube-related features. Local playback and library management work without a network connection.

| Destination | When | What is sent |
| --- | --- | --- |
| `https://noembed.com/embed` | Adding a YouTube video | The video URL containing the video ID. No app account or identifiers. In the desktop app this request is made by the Rust shell with a generic `Monochrome/1.0` user agent and no cookies. |
| `https://www.youtube.com/oembed` | Importing a YouTube playlist | The playlist URL containing the playlist ID. Desktop requests are made by the Rust shell without cookies. |
| `https://i.ytimg.com` | Showing YouTube artwork | The video ID in the image URL. |
| `https://www.youtube.com/iframe_api` and YouTube player hosts | Playing YouTube content or importing a playlist | Loading YouTube's IFrame Player API and embedded player. YouTube/Google receives standard web request data such as IP address, browser/WebView details, and cookies or local storage in its own origin, under Google's privacy policy. |
| `https://www.youtube.com/oembed` / YouTube IFrame API | Playlist import | The playlist ID is used to fetch the playlist title and enumerate videos. |

In browser preview mode (`npm run dev:web`), metadata and thumbnails are requested directly by your browser instead of the Rust shell. Browser CORS rules apply.

The app does not send your library, local filenames, listening history, or backup contents to the developer or any analytics service. Third-party services listed above are independent of Monochrome and handle data under their own privacy policies.

## Your choices

- Keep the app offline and use only local files if you do not want any YouTube-related requests.
- Clear library data at any time from **Settings & more > Erase all data**.
- Review a JSON backup before sharing it; it contains your track metadata, playlists, and preferences.
- Export local audio files only to folders you choose. The Rust exporter never reads files; it only writes after you pick a destination folder.
