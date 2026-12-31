# Release checklist

Use this checklist before publishing a Windows build. Nothing here publishes automatically.

## 1. Version and metadata

- [ ] Update the version in `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json` together.
- [ ] Review `README.md`, `SECURITY.md`, and `PRIVACY.md` for behavior changes.
- [x] Project license: MIT (`LICENSE`, copyright 2026 ZeroTwo_sss). Update the holder/year if needed.

## 2. Automated checks

```powershell
npm ci
npm run check
cargo test --manifest-path src-tauri/Cargo.toml
npm audit --audit-level=high
# Optional if cargo-audit is installed:
cargo audit --file src-tauri/Cargo.lock
```

All checks must pass before packaging. Run the Rust tests after any change under `src-tauri/src/`.

## 3. Package and smoke-test

```powershell
npm run package
```

The NSIS installer is written to `src-tauri/target/release/bundle/nsis/`. On a clean Windows VM (without Node/Rust installed):

- [ ] Install from the NSIS installer as a standard user. Confirm the WebView2 bootstrapper runs if WebView2 is missing.
- [ ] Launch Monochrome from the Start menu or installer; confirm the window opens centered with the expected size/minimum size, a tray icon appears, and there are no console errors. Confirm only one Monochrome process tree runs.
- [ ] Import MP3, WAV, OGG, and FLAC files; verify playback, seeking, queue, shuffle/repeat, and restart persistence.
- [ ] Add a YouTube video by URL; verify the native metadata lookup succeeds and the embedded player loads.
- [ ] Import a YouTube playlist; verify its tracks show titles and the playlist appears in YouTube Streams, on the Playlists page under **YouTube Playlists** (counted in the header subtitle, with mosaic, track count, duration, and Open button), and in the sidebar under **YouTube playlists**. Confirm it is not added to the Library and does not create a duplicate editable playlist; opening it from the Playlists page or sidebar switches to YouTube Streams with that source selected. Confirm creating a normal playlist still works and the empty state only appears when neither kind exists. If YouTube blocks embedding for a video, confirm the error is shown and playback advances gracefully.
- [ ] Use **Settings & more > Export backup (.json)**. Confirm a native Save dialog appears, save the file, and inspect that it contains metadata and no audio blobs.
- [ ] Restore the backup; confirm data merges and invalid entries are ignored without errors, and that auto-created YouTube playlist mirrors from older backups don't come back as playlists.
- [ ] Use **Export local audio files**; confirm a native folder picker appears and files are written with sanitized, non-overwriting names.
- [ ] Test **Erase all data** and confirm the library is cleared.
- [ ] Confirm no network requests occur beyond YouTube-related hosts plus the local Tauri IPC origin (use browser devtools or a proxy).
- [ ] Confirm the app creates no unexpected files outside its WebView2 data folder and user-selected save/export locations, and writes no registry values other than the `Monochrome` startup entry when that toggle is enabled.
- [ ] Run the browser preview (`npm run dev:web`) and confirm local import/playback and the browser download fallback still work.
- [ ] Launch the app from a background shell while another window has focus. Confirm the window opens without stealing focus and with animations paused (`html.app-inactive`). Focus the window and confirm the visualizer, pulse, and progress display resume.
- [ ] Start local playback, then switch to another app. Confirm audio keeps playing while visualizer/tempo timers stop and total CPU in Task Manager stays below 1%; return focus and confirm the visuals resume.
- [ ] With a local track playing in the foreground, enable **Settings & more > Performance > Performance mode**. Confirm the visualizer, pulse, row equalizers, and other cosmetic animations stop, progress still advances about once per second, seeking works, and Task Manager CPU drops. Toggle it off and confirm the visuals resume. Restart the app and confirm the setting persisted.
- [ ] With YouTube playback active, switch away and confirm audio continues, the iframe stays alive, and the progress timer stops. Expect higher CPU than local playback because the YouTube player decodes video; this is a documented limitation.
- [ ] Open **Settings & more** and confirm **Desktop & startup** shows "Launch at Windows startup" (off) and "Minimize to tray when closed" (on). In the browser preview, confirm both switches are disabled and the desktop-app note is shown.
- [ ] With a local track playing, click the window close button. Confirm the window hides, the process stays alive in the tray, audio keeps playing, and visual effects stay paused. Left-click the tray icon and confirm the window returns with the previous view and playback. Close again, use the tray menu for Play/Pause, Next, and Previous, and confirm each action works while hidden. Use tray **Quit** and confirm the process exits cleanly. Re-launching Monochrome while it is hidden in the tray should restore the existing window instead of starting a second instance.
- [ ] Pause a local track (or let it finish), leave it paused for a few seconds, and confirm the player still shows the paused position and duration without errors in the console. Seek while paused, then press Play and confirm playback resumes at the new position with volume, mute, and speed preserved. Resume a track paused within the last few seconds and confirm it does not skip; pause near the end and confirm Play restarts the track.
- [ ] While stopped or paused, close the window to the tray and leave it hidden for several seconds. Confirm the app settles into low memory use (Task Manager or `Get-Counter` / process working set) and that left-clicking the tray icon restores the same view, track, and paused position. Repeat with a local track playing: confirm audio keeps advancing while hidden and the window still restores cleanly. Start from a `--minimized` launch and confirm the window restores and responds normally.
- [ ] With the window hidden and a local track paused, use the tray Play action (or start playback, hide, then pause from the tray) and confirm the hidden webview wakes, playback starts, and memory settles again when paused.
- [ ] With the WebView2 flags in place, confirm local playback and YouTube playback still work (no missing-codec or player errors), including paused local seek/resume and YouTube pause/resume/reload at the saved position. Confirm no GPU process and no `utility:AudioService` process are created (local audio runs in the browser process), and that playback controls, metadata lookup, and playlist import behave as before. Check that animations and YouTube video still feel smooth with `--enable-low-end-device-mode`; drop that flag if they do not. Note that `crashpad-handler` still runs despite `--disable-breakpad`.
- [ ] Turn off **Minimize to tray when closed**, restart the app, and confirm the close button now exits the process; turn it back on and confirm the setting persists. Use **Erase all data** with startup enabled and confirm the startup entry is removed.
- [ ] Enable **Launch at Windows startup**. Confirm `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` gains a `Monochrome` value pointing at the installed `monochrome.exe` with `--minimized`, and confirm the toggle reads back as on after reopening Settings and restarting the app. Sign out/in (or run the recorded command) and confirm Monochrome starts hidden in the tray with no window shown or focus stolen. Disable the toggle and confirm the registry value is removed.
- [ ] Uninstall Monochrome while the startup toggle is enabled and confirm the `Monochrome` value under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` is removed.
- [ ] With a local track playing, open **Focus mode**. Confirm the window enters fullscreen, the sidebar, top bar, now playing panel, and player bar are hidden, leaving only the artwork, track info, focus timer, and pulse stage, and that the pulse runs at full strength even when Windows reduced motion is enabled. Change tracks and confirm artwork/title update while the timer keeps running; start and reset the timer. Exit with **Esc** and with the **Exit** button, confirming the previous view and window size return, fullscreen ends, and the timer stops. Enter Focus mode from an already fullscreen window and confirm leaving it stays fullscreen.

## 4. Code signing (required before public distribution)

The repository does not include a signing certificate. Obtain an Authenticode code-signing certificate (OV or EV) and sign the installer and executables before publishing.

- [ ] Sign `Monochrome.exe` and the NSIS installer with `signtool` (SHA-256, RFC 3161 timestamp), or configure Tauri's Windows `certificateThumbprint`, `digestAlgorithm`, and `timestampUrl` settings in a local/CI-only configuration.
- [ ] Verify signatures with `signtool verify /pa /v <file>`.
- [ ] Confirm SmartScreen reputation/behavior on a clean machine.
- [ ] Never commit certificates, private keys, passwords, or token-bearing configuration.

## 5. Publish

- [ ] Compute SHA-256 checksums for the installer and any standalone executable.
- [ ] Create a Git tag matching the release version.
- [ ] Attach the installer, checksums, and release notes to the release page.
- [ ] State known limitations in the release notes: Windows x64 only, YouTube third-party dependency/ToS risk, unsigned/SmartScreen status if not yet signed, backup metadata-only behavior, WebView2 memory floor, YouTube background playback CPU, and software-rendered foreground animation cost (reduced by Performance mode).
