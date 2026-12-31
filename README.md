# Monochrome

**A lightweight Windows desktop music player for local files and YouTube — under 0.1% idle CPU, ~100–215 MB idle RAM, with focus-aware animations that pause while you game.**

Monochrome plays audio files stored on your PC and YouTube videos or playlists through YouTube's embedded player, with playlists, a queue, focus mode, a visualizer, a pulse effect, and a Performance mode that keeps foreground playback quiet.

There are no accounts, no telemetry, and no cloud sync.

## Screenshots

![Monochrome library playing a local track with the visualizer and pulse glow](docs/screenshots/library.png)

| Settings and Performance mode | YouTube playback |
| --- | --- |
| ![Settings & more with the Performance mode toggle](docs/screenshots/settings-performance.png) | ![YouTube view playing a track with the simulated pulse panel](docs/screenshots/youtube.png) |

![Focus Mode in fullscreen with artwork, track info, focus timer, and the pulse stage](docs/screenshots/focus.png)

## Features

- **Local library** - import MP3, WAV, OGG, and FLAC files. The Library holds local files plus individual YouTube videos added by URL; audio is stored locally in IndexedDB, not copied into a separate media folder.
- **YouTube streams** - play individual videos or import playlists via YouTube's IFrame Player. Imported YouTube playlists stay out of the Library, but also appear on the Playlists page and in the sidebar (as derived entries, not duplicate playlists); opening one jumps straight to it in YouTube Streams. Video metadata is looked up on demand.
- **Playlists and queue** - create your own playlists, reorder the queue, shuffle, and repeat. Your playlists and imported YouTube playlists are shown together on the Playlists page.
- **Tray and Windows startup** - closing the window hides Monochrome to the system tray by default while music keeps playing; left-click the tray icon to restore it, or right-click for Show, Play/Pause, Previous, Next, and Quit. Settings & more > Desktop & startup can turn off "Minimize to tray when closed" or enable "Launch at Windows startup", which starts Monochrome minimized to the tray when you sign in. Uninstalling removes the startup entry.
- **Focus mode** - an immersive fullscreen view that hides the rest of the app, leaving only the artwork, track info, focus timer, and a full-strength pulse stage. The timer and track keep updating as tracks change; **Esc** or **Exit** restores your previous view and window size.
- **Visualizer and pulse** - a Web Audio visualizer for local tracks and a tempo-synced glow for YouTube tracks (including tap tempo). Focus mode always pulses at full strength, even when Windows reduced motion is on; the rest of the app still respects reduced motion.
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
npm test           # Vitest unit tests (72 tests)
npm run build:web  # Production web build in dist/
npm run check      # lint + test + web build
```

Rust unit tests cover the desktop commands' validation helpers, tray behavior, and Windows startup registration (using an isolated temporary registry value name):

```powershell
cargo test --manifest-path src-tauri/Cargo.toml
```

### Build the Windows installer

```powershell
npm run package
```

This builds the frontend and then creates an NSIS installer under `src-tauri/target/release/bundle/nsis/`. Use `npm run build` if you want the executable without an installer.

## How it works

- **Shell:** Tauri v2 (Rust) with the system WebView2 runtime. The app uses the HTTPS custom protocol (`useHttpsScheme`), runs a single instance, owns a system tray icon, and only exposes seven Tauri commands:
  - `save_text_file` - pick a path with a native save dialog and write the JSON backup.
  - `export_audio_files` - pick a folder and write decoded audio files with sanitized, non-overwriting names.
  - `fetch_youtube_metadata` - fetch a video title/author from noembed or a playlist title/author from YouTube oEmbed. The URL is built in Rust from an allowlist and a validated YouTube ID; the renderer cannot pass arbitrary URLs.
  - `set_close_to_tray` - tell the shell whether the close button should hide to the tray or exit.
  - `get_autostart_enabled` / `set_autostart_enabled` - read or update the per-user Windows startup entry (`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, value `Monochrome`, command `"<current exe>" --minimized`).
  - `set_playback_active` - tell the shell whether audio or video is currently playing so a hidden, idle window can be suspended and is resumed before playback starts.
- **Tray and startup:** the main window is created hidden and shown on normal launches; a `--minimized` launch (used by the startup entry) leaves it in the tray. Closing the window hides it when "Minimize to tray when closed" is on (the default); the tray menu sends Play/Pause, Previous, and Next actions to the page. Launching a second instance restores and focuses the existing window. A hidden window with nothing playing suspends its WebView2 page and resumes it when shown or when playback starts; a hidden window that is playing is never suspended.
- **Frontend:** plain HTML, CSS, and ordered classic scripts under `src/`. Vite serves the dev server, bundles CSS, and copies the classic scripts into `dist/js/`. A small bridge in `src/js/00-platform.js` calls Tauri when running in the desktop shell and falls back to browser APIs otherwise (downloads and `fetch`) when previewed with `npm run dev:web`.
- **Storage:** IndexedDB and `localStorage` inside the WebView2 profile. The Rust side does not open a database or read arbitrary files.
- **Desktop-only vs. browser preview:** native save/export dialogs, Rust-side metadata lookup, the system tray, close-to-tray, and Windows startup registration are used in the packaged app; the Desktop & startup switches are disabled in the browser preview. Browser preview uses anchor downloads and `fetch`; the browser is subject to CORS and can trigger multiple-download prompts during audio export.
- **Focus and background behavior:** the Rust shell watches the Windows foreground window (`SetWinEventHook` plus a 200 ms watchdog, with Tauri's window focus events on other platforms) and tells the page when Monochrome is in front. See [Performance and background behavior](#performance-and-background-behavior).

## Performance and background behavior

Monochrome is tuned to stay quiet when idle or unfocused while audio keeps playing. Numbers below are from release builds on an 8-logical-core Windows machine, summing CPU and memory across `monochrome.exe` and all of its WebView2 processes. No WebView2 GPU process is created.

| Scenario | CPU | Working set | Private WS |
| --- | --- | --- | --- |
| Empty library, idle and unfocused (settled) | <0.1% (0–0.06 s CPU in 10 s samples) | ~67–100 MB | ~18–30 MB |
| Seeded library, idle and unfocused | <0.1% | ~86–219 MB (trims over time) | ~27–50 MB |
| Local 48 kHz stereo WAV, playing in background | ~0.5% (0.39 s CPU in a 10 s hidden sample) | ~208–270 MB | ~54–62 MB |
| Local WAV paused (audio pipeline released) | <0.1% (0 s CPU in a 10 s sample) | ~202–272 MB | ~49–68 MB |
| Hidden to tray, paused/idle (suspended) | ~0% | ~248 MB at 10 s → 173 MB at 30 s | ~57 MB → ~30–35 MB |
| Hidden to tray, local WAV playing | ~0.5% | ~270–282 MB | ~62–80 MB |
| YouTube video playing in background | ~3–4% (3.2–4.2% in 10 s samples) | ~406–437 MB | ~155–176 MB |
| YouTube paused (iframe unloaded) | <0.1% | ~252–272 MB | ~62–68 MB |

Memory ranges cover single-run release samples across two passes (with and without `--enable-low-end-device-mode`) because working sets trim and rebound with Windows memory pressure and YouTube's own iframe renderer varies between runs. The empty library was about 292–294 MB working set / 57 MB private shortly after launch, then dropped as WebView2 trimmed under the low-memory target (for example to ~67 MB / 18 MB at 32 s, and back to ~98 MB / 30 MB later in another run). There is no `AudioService` helper process; local audio runs inside WebView2's browser process, so a fresh local or YouTube session has 6–7 processes in total (the YouTube iframe adds one renderer). Local hidden playback kept advancing while hidden, the suspended hidden webview's timers stayed completely frozen until restored, and paused local seek/resume and YouTube pause/resume/reload all preserved their positions.

A GPU-enabled WebView2 test (browser flags removed) roughly halved foreground animation CPU in a debug build (about 5.7% instead of 10.2%) but added a GPU process and roughly 90 MB to the idle working set, and did not reduce background YouTube CPU. GPU acceleration therefore stays off so the idle and memory floor remain as low as possible.

How it gets there:

- **Lazy YouTube player** - the IFrame API script and player iframe are not loaded until a YouTube track starts, and are destroyed on pause, switch, or end. An idle YouTube view has no iframes or YouTube scripts.
- **Focus-gated page work** - while `html.app-inactive` is set (another app is in front, the window is minimized, or it is hidden in the tray), the visualizer loop, pulse animation, tempo detection, row equalizers, and progress timer are paused while audio keeps playing. Local Web Audio analyzers are disconnected and the flat EQ bypasses its filters in the background. Closing to the tray therefore keeps playback running at the same background cost as any other unfocused window.
- **Performance mode** - Settings & more > Performance > Performance mode stops the visualizer and pulse, pauses row equalizers, disconnects the local Web Audio analyzers, and throttles progress repaints to about once a second, even while the window is focused. Playback and the progress/seek controls are unchanged.
- **Cheap pulse and timers** - pulse values are written as CSS variables only on `.player-bar` and `#npPanel` (or only on `#focusView` in Focus Mode), not `<html>`, so each frame restyles a small subtree instead of the whole document, and both animation loops skip frames to run near 25–30 fps instead of every display refresh. The now-playing progress fill updates in steps rather than through a CSS width transition, which used to keep a layout/paint animation running during most of playback. The ambient bloom and the Focus Mode background wash are static, and Focus Mode animates only opacity and transforms (artwork scale, ring, halo) so software rendering stays affordable. The sleep timer uses one deadline timeout plus a fade-only 250 ms tick, and the focus timer is cleaned up when leaving its view.
- **Software rendering and lean browser flags** - WebView2 starts with `--disable-gpu --in-process-gpu --disable-software-rasterizer`, so the compositor runs in-process instead of spawning GPU processes, plus `--enable-low-end-device-mode` for Chromium's low-footprint cache profile. Unused browser features are turned off: background networking, component updates, sync, default apps, extensions, first-run UI, Chromium's breakpad crash reporter (`--disable-breakpad`), the separate `AudioService` process (`AudioServiceOutOfProcess`), spare renderer, translate, optimization hints, media router, autofill server communication, and Edge autofill/shopping/wallet extras. V8's young generation heap is capped with `--js-flags=--scavenger_max_new_space_capacity_mb=8`. On the embedded profile the shell also disables the status bar, general autofill, and password saving. WebView2 still starts its own `crashpad-handler` helper process regardless of `--disable-breakpad`; site isolation and CSP are left intact.
- **Low-memory WebView2** - on Windows the shell asks WebView2 for its low memory usage target level at startup and re-applies it after every `Resume`, so idle trimming behaves the same before and after a tray restore.
- **Lazy local audio and idle teardown** - the `<audio>` element and Web Audio graph are created on first local playback, so an idle or YouTube-only session never initialises local audio resources. Pausing local playback (or switching to YouTube, or reaching the end of the queue) pauses and unloads the `<audio>` element, revokes its blob URL, closes the Web Audio context, and clears the visualizer analysers while preserving the paused position, duration, volume, mute, and playback rate. Resuming rebuilds the pipeline at the paused spot.
- **Hidden idle suspension** - when the window is hidden to the tray and playback is stopped, the page tells the Rust shell through `set_playback_active`; the shell hides and suspends the WebView2 controller with `TrySuspend` so the renderer can release memory. Showing the window or starting playback resumes it first. A hidden window that is still playing stays active.

Caveats worth knowing:

- **Idle hits ~0.1%, playback does not.** About 0.3–0.5% total CPU is the floor for local background playback on 48 kHz stereo audio, mostly WebView2's audio renderer (now in-process). Low-sample-rate sources cost more: a 22.05 kHz mono WAV measured ~0.8% in the background because Chromium resamples it. 48 kHz stereo is the realistic case.
- **YouTube playback is heavier in the background.** The official IFrame player keeps decoding and compositing video; repeated measurements ranged from about 2% to 6% CPU depending on the run, with most of the cost in WebView2's browser and iframe renderer processes. The player exposes no audio-only mode, and hiding the preview with `display: none` while backgrounded made no measurable difference.
- **Memory is set by WebView2 and settles over time.** Working sets move a lot: the same empty library measured about 292–294 MB / 57 MB private shortly after launch, about 67–100 MB / 18–30 MB once WebView2 had trimmed under the low-memory target, and rebounded later in the same run. WebView2 still starts its `crashpad-handler` helper (about 13–19 MB) despite `--disable-breakpad`. After a YouTube session its IFrame API stays loaded in the page (even though the player iframe is destroyed on pause), so local playback afterwards measured roughly 20–30 MB working set / 10–18 MB private higher than before YouTube; a fresh local session does not carry that. A 40–100 MB total footprint while playing or with a large library would require a different webview or native UI.
- **Foreground animation costs CPU.** Pulse and the visualizer are rendered in software under the flags above. On the test machine the two together measured about 7.2% CPU in the foreground (down from ~14.7% before the 30 fps caps, stepped progress fill, and analyser fixes). Performance mode brings the same focused playback down to about 1.6% by pausing those visuals and disconnecting the analysers. Background playback is unaffected because those animations are already paused.
- **Focus Mode pulses harder.** Focus Mode ignores the Calm/Balanced/Intense pulse scaling and keeps the full pulse even under Windows reduced motion, because it is an explicit foreground view. At 1920×1080 in a debug build, Focus Mode with the pulse running measured about 12–14% foreground CPU, versus about 1% with the pulse paused or Performance mode on. It is still gated by the foreground check, so switching away pauses it like any other animation.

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
  src/lib.rs          Tauri setup, commands, validation helpers, Rust tests
  src/tray.rs         System tray icon, menu, and close-to-tray state
  src/memory.rs       WebView2 low-memory/profile tuning and hidden-idle suspension
  src/autostart.rs    Per-user Windows startup registration
  src/main.rs         Desktop entry point
  tauri.conf.json     Window, CSP, and NSIS configuration
  nsis-hooks.nsh      Uninstall hook that removes the startup entry
  capabilities/       Window capability (no plugin permissions granted)
  icons/              Windows/macOS icon set
tests/                Vitest tests and the VM script loader
```

## Limitations and notes

- **Windows only for now.** The NSIS installer is configured for Windows x64; other bundles are not set up.
- **YouTube is third-party and can change.** Playback uses the official embedded player. Playlist import enumerates videos through the IFrame Player API (`getPlaylist`), which is not a documented public API and may break if YouTube changes it. This project is not affiliated with or endorsed by YouTube. Review YouTube's Terms of Service before distributing publicly.
- **Video metadata uses noembed.** If noembed is unavailable, the video still plays and falls back to `YouTube Video` / `YouTube` until the player backfills the title and duration.
- **Backups contain metadata only.** Local audio blobs stay in IndexedDB; restore merges local metadata onto existing local files by ID or filename/size and skips files it cannot find. Auto-created playlist mirrors from older backups are dropped on restore; any non-playlist tracks you added to them are kept as a normal playlist. When upgrading from an older build, those untouched mirrors are removed from existing data on first launch.
- **Tray and startup are desktop-only.** The browser preview can't minimize to a tray or register Windows startup, so those switches are disabled there. Startup registration is opt-in and stored only in the current user's registry hive; it is removed when you turn it off, erase all data, or uninstall Monochrome.
- **Not code-signed yet.** A public release should be signed with an Authenticode certificate; unsigned installers trigger SmartScreen warnings.
- **Memory floor from WebView2.** Expect roughly 67–220 MB working set when idle depending on library size and how long Windows has trimmed working sets, about 200–270 MB while paused or playing local audio (higher, up to ~282 MB, after a YouTube session), about 250–270 MB after YouTube stops (its iframe renderer exits but WebView2 helpers and the loaded YouTube API remain), and about 406–437 MB while YouTube video is playing. Hiding an idle window to the tray suspends the webview and lowers memory further (~173 MB at 30 s); see [Performance and background behavior](#performance-and-background-behavior).
- **Background CPU varies by source.** Idle is under 0.1%; local background playback is about 0.3% for 48 kHz stereo and ~0.8% for 22.05 kHz mono; backgrounded YouTube playback ranges from about 2% to 6% depending on the run because the embedded video keeps decoding.

## License

MIT © 2026 ZeroTwo_sss. See [LICENSE](LICENSE).
