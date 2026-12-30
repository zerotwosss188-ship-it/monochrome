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

All checks must pass before packaging. Run the Rust tests after any change to `src-tauri/src/lib.rs`.

## 3. Package and smoke-test

```powershell
npm run package
```

The NSIS installer is written to `src-tauri/target/release/bundle/nsis/`. On a clean Windows VM (without Node/Rust installed):

- [ ] Install from the NSIS installer as a standard user. Confirm the WebView2 bootstrapper runs if WebView2 is missing.
- [ ] Launch Monochrome; confirm the window opens centered with the expected size/minimum size and no console errors.
- [ ] Import MP3, WAV, OGG, and FLAC files; verify playback, seeking, queue, shuffle/repeat, and restart persistence.
- [ ] Add a YouTube video by URL; verify the native metadata lookup succeeds and the embedded player loads.
- [ ] Import a YouTube playlist; verify titles and linked playlist behavior. If YouTube blocks embedding for a video, confirm the error is shown and playback advances gracefully.
- [ ] Use **Settings & more > Export backup (.json)**. Confirm a native Save dialog appears, save the file, and inspect that it contains metadata and no audio blobs.
- [ ] Restore the backup; confirm data merges and invalid entries are ignored without errors.
- [ ] Use **Export local audio files**; confirm a native folder picker appears and files are written with sanitized, non-overwriting names.
- [ ] Test **Erase all data** and confirm the library is cleared.
- [ ] Confirm no network requests occur beyond YouTube-related hosts plus the local Tauri IPC origin (use browser devtools or a proxy).
- [ ] Confirm the app creates no unexpected files outside its WebView2 data folder and user-selected save/export locations.
- [ ] Run the browser preview (`npm run dev:web`) and confirm local import/playback and the browser download fallback still work.
- [ ] Launch the app from a background shell while another window has focus. Confirm the window opens without stealing focus and with animations paused (`html.app-inactive`). Focus the window and confirm the visualizer, pulse, and progress display resume.
- [ ] Start local playback, then switch to another app. Confirm audio keeps playing while visualizer/tempo timers stop and total CPU in Task Manager stays below 1%; return focus and confirm the visuals resume.
- [ ] With a local track playing in the foreground, enable **Settings & more > Performance > Performance mode**. Confirm the visualizer, pulse, row equalizers, and other cosmetic animations stop, progress still advances about once per second, seeking works, and Task Manager CPU drops. Toggle it off and confirm the visuals resume. Restart the app and confirm the setting persisted.
- [ ] With YouTube playback active, switch away and confirm audio continues, the iframe stays alive, and the progress timer stops. Expect higher CPU than local playback because the YouTube player decodes video; this is a documented limitation.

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
