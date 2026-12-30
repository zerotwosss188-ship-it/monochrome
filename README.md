# Monochrome

**A lightweight Windows desktop music player for local files and YouTube — under 0.1% idle CPU, ~311 MB RAM, with focus-aware animations that pause while you game.**

Monochrome plays audio files stored on your PC and YouTube videos or playlists through YouTube's embedded player, with playlists, a queue, focus mode, a visualizer, a pulse effect, and a Performance mode that keeps foreground playback quiet.

There are no accounts, no telemetry, and no cloud sync.

## Screenshots

![Monochrome library playing a local track with the visualizer and pulse glow](docs/screenshots/library.png)

| Settings and Performance mode | YouTube playback |
| --- | --- |
| ![Settings & more with the Performance mode toggle](docs/screenshots/settings-performance.png) | ![YouTube view playing a track with the simulated pulse panel](docs/screenshots/youtube.png) |

## Features

- **Local library** - import MP3, WAV, OGG, and FLAC files. Audio is stored locally in IndexedDB, not copied into a separate media folder.
- **YouTube streams** - play individual videos or import playlists via YouTube's IFrame Player. Video metadata is looked up on demand.
- **Playlists and queue** - create playlists, reorder the queue, shuffle, and repeat.
- **Focus mode** - a distraction-light now-playing view with an optional focus timer.
- **Visualizer and pulse** - a Web Audio visualizer for local tracks and a tempo-synced glow for YouTube tracks (including tap tempo).
- **Performance mode** - a Settings toggle that pauses the visualizer, pulse, and other cosmetic animation even while the window is focused, so playback stays at its lowest CPU while you game or share your screen.
- **Backup and export** - save library metadata as JSON with a native save dialog, restore from a backup, and export local audio files to a folder you choose.
- **Playback controls** - volume, speed, five-band EQ presets, sleep timer, media keys where supported, and resume positions.

## Requirements

- Windows 10 or 11 (x64)
- [Node.js](https://nodejs.org/) 22.13 or newer (tested with 24.21.0)
- Rust stable with the MSVC toolchain (tested with 1.101.0) and Visual Studio 2022 Build Tools with the **Desktop development with C++** workload
- Microsoft Edge WebView2 Runtime (already present on current Windows 10/11; the installer bootstraps it if missing)

## Development

```powershell
npm install

# Run the desktop app with hot reload
npm run dev

# Run only the web frontend in a browser at http://127.0.0.1:1420
npm run dev:web
```

If `cargo` is not on your `PATH`, add `%USERPROFILE%\.cargo\bin` before running Tauri commands.

```powershell
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
npm run dev
```

### Checks

```powershell
npm run lint       # ESLint (frontend and tests)
npm test           # Vitest unit tests (37 tests)
npm run build:web  # Production web build in dist/
npm run check      # lint + test + web build
```

Rust unit tests cover the desktop commands' validation helpers:

```powershell
cargo test --manifest-path src-tauri/Cargo.toml
```

### Build the Windows installer

```powershell
npm run package
```

This builds the frontend and then creates an NSIS installer under `src-tauri/target/release/bundle/nsis/`. Use `npm run build` if you want the executable without an installer.

## How it works

- **Shell:** Tauri v2 (Rust) with the system WebView2 runtime. The app uses the HTTPS custom protocol (`useHttpsScheme`), runs a single instance, and only exposes three Tauri commands:
  - `save_text_file` - pick a path with a native save dialog and write the JSON backup.
  - `export_audio_files` - pick a folder and write decoded audio files with sanitized, non-overwriting names.
  - `fetch_youtube_metadata` - fetch a video title/author from noembed or a playlist title/author from YouTube oEmbed. The URL is built in Rust from an allowlist and a validated YouTube ID; the renderer cannot pass arbitrary URLs.
- **Frontend:** plain HTML, CSS, and ordered classic scripts under `src/`. Vite serves the dev server, bundles CSS, and copies the classic scripts into `dist/js/`. A small bridge in `src/js/00-platform.js` calls Tauri when running in the desktop shell and falls back to browser APIs otherwise (downloads and `fetch`) when previewed with `npm run dev:web`.
- **Storage:** IndexedDB and `localStorage` inside the WebView2 profile. The Rust side does not open a database or read arbitrary files.
- **Desktop-only vs. browser preview:** native save/export dialogs and Rust-side metadata lookup are used in the packaged app. Browser preview uses anchor downloads and `fetch`; the browser is subject to CORS and can trigger multiple-download prompts during audio export.
- **Focus and background behavior:** the Rust shell watches the Windows foreground window (`SetWinEventHook` plus a 200 ms watchdog, with Tauri's window focus events on other platforms) and tells the page when Monochrome is in front. See [Performance and background behavior](#performance-and-background-behavior).

## Performance and background behavior

Monochrome is tuned to stay quiet when idle or unfocused while audio keeps playing. Numbers below are from a release build (`npm run package`) on an 8-logical-core Windows machine, summing CPU and memory across `monochrome.exe` and all of its WebView2 processes. No WebView2 GPU process is created.

| Scenario | CPU | Working set | Private WS |
| --- | --- | --- | --- |
| Library idle, unfocused | <0.1% | 311 MB | 63 MB |
| Library idle, focused | <0.1% | 318 MB | 64 MB |
| YouTube view idle (no playback) | <0.1% | 324 MB | 66 MB |
| Local 48 kHz stereo WAV, playing in background | ~0.3% | 421 MB | 122 MB |
| YouTube video playing in background | ~2–6% (varies by run) | 549–614 MB | 189–252 MB |
| Local 48 kHz stereo WAV, foreground with pulse + visualizer | ~7.2% | 431 MB | 124 MB |
| Local 48 kHz stereo WAV, foreground with Performance mode on | ~1.6% | 384 MB | 82 MB |

A GPU-enabled WebView2 test (browser flags removed) roughly halved foreground animation CPU in a debug build (about 5.7% instead of 10.2%) but added a GPU process and roughly 90 MB to the idle working set, and did not reduce background YouTube CPU. GPU acceleration therefore stays off so the idle and memory floor remain as low as possible.

How it gets there:

- **Lazy YouTube player** - the IFrame API script and player iframe are not loaded until a YouTube track starts, and are destroyed on pause, switch, or end. An idle YouTube view has no iframes or YouTube scripts.
- **Focus-gated page work** - while `html.app-inactive` is set, the visualizer loop, pulse animation, tempo detection, row equalizers, and progress timer are paused while audio keeps playing. Local Web Audio analyzers are disconnected and the flat EQ bypasses its filters in the background.
- **Performance mode** - Settings & more > Performance > Performance mode stops the visualizer and pulse, pauses row equalizers, disconnects the local Web Audio analyzers, and throttles progress repaints to about once a second, even while the window is focused. Playback and the progress/seek controls are unchanged.
- **Cheap pulse and timers** - pulse values are written as CSS variables only on `.player-bar` and `#npPanel`, not `<html>`, so each frame restyles two small subtrees instead of the whole document, and both animation loops skip frames to run near 25–30 fps instead of every display refresh. The now-playing progress fill updates in steps rather than through a CSS width transition, which used to keep a layout/paint animation running during most of playback. The ambient bloom is static. The sleep timer uses one deadline timeout plus a fade-only 250 ms tick, and the focus timer is cleaned up when leaving its view.
- **Software rendering** - WebView2 starts with `--disable-gpu --in-process-gpu --disable-software-rasterizer`, so the compositor runs in-process instead of spawning GPU processes.

Caveats worth knowing:

- **Idle hits ~0.1%, playback does not.** About 0.3% total CPU is the floor for local background playback on 48 kHz stereo audio, mostly WebView2's audio renderer. Low-sample-rate sources cost more: a 22.05 kHz mono WAV measured ~0.8% in the background because Chromium resamples it. 48 kHz stereo is the realistic case.
- **YouTube playback is heavier in the background.** The official IFrame player keeps decoding and compositing video; repeated measurements ranged from about 2% to 6% CPU depending on the run, with most of the cost in WebView2's browser and iframe renderer processes. The player exposes no audio-only mode, and hiding the preview with `display: none` while backgrounded made no measurable difference.
- **Memory is set by WebView2.** The runtime alone accounts for roughly 300 MB working set before any track plays, and the YouTube iframe adds more. A 40–100 MB total footprint would require a different webview or native UI.
- **Foreground animation costs CPU.** Pulse and the visualizer are rendered in software under the flags above. On the test machine the two together measured about 7.2% CPU in the foreground (down from ~14.7% before the 30 fps caps, stepped progress fill, and analyser fixes). Performance mode brings the same focused playback down to about 1.6% by pausing those visuals and disconnecting the analysers. Background playback is unaffected because those animations are already paused.

## Security and privacy

- [SECURITY.md](SECURITY.md) documents the threat model, trust boundaries, and implemented controls.
- [PRIVACY.md](PRIVACY.md) lists exactly what is stored locally and which third parties receive network requests.
- [RELEASE.md](RELEASE.md) is the checklist for publishing a signed installer.

In short: strict CSP, no inline event handlers, allowlisted metadata requests, native dialogs for file writes, hardened backup restore validation, no telemetry, and no remote code beyond YouTube's embedded player and IFrame API loaded when YouTube playback or playlist import is used.

## Project layout

```text
src/
  index.html          App shell
  favicon.svg
  js/                 Ordered classic scripts (00-platform.js first)
  styles/             CSS files
src-tauri/
  src/lib.rs          Tauri commands, validation helpers, Rust tests
  src/main.rs         Desktop entry point
  tauri.conf.json     Window, CSP, and NSIS configuration
  capabilities/       Window capability (no plugin permissions granted)
  icons/              Windows/macOS icon set
tests/                Vitest tests and the VM script loader
```

## Limitations and notes

- **Windows only for now.** The NSIS installer is configured for Windows x64; other bundles are not set up.
- **YouTube is third-party and can change.** Playback uses the official embedded player. Playlist import enumerates videos through the IFrame Player API (`getPlaylist`), which is not a documented public API and may break if YouTube changes it. This project is not affiliated with or endorsed by YouTube. Review YouTube's Terms of Service before distributing publicly.
- **Video metadata uses noembed.** If noembed is unavailable, the video still plays and falls back to `YouTube Video` / `YouTube` until the player backfills the title and duration.
- **Backups contain metadata only.** Local audio blobs stay in IndexedDB; restore merges local metadata onto existing local files by ID or filename/size and skips files it cannot find.
- **Not code-signed yet.** A public release should be signed with an Authenticode certificate; unsigned installers trigger SmartScreen warnings.
- **Memory floor from WebView2.** Expect roughly 310–325 MB working set when idle, 420–430 MB during local foreground playback with animations on, and about 380 MB with Performance mode on; YouTube playback and its iframe add more; see [Performance and background behavior](#performance-and-background-behavior).
- **Background CPU varies by source.** Idle is under 0.1%; local background playback is about 0.3% for 48 kHz stereo and ~0.8% for 22.05 kHz mono; backgrounded YouTube playback ranges from about 2% to 6% depending on the run because the embedded video keeps decoding.

## License

MIT © 2026 ZeroTwo_sss. See [LICENSE](LICENSE).
