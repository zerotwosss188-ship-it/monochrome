# Security Policy

## Supported versions

Security fixes target the latest `1.x` release.

## Reporting a vulnerability

Please report vulnerabilities privately using the repository's security advisory feature (or contact the maintainer directly if no advisory channel exists yet). Include the affected version, reproduction steps, and impact, and allow time for a fix before public disclosure. Do not include personal data or secrets in reports.

## Threat model

### Assets

- The user's local audio files and library metadata (titles, playlists, play history, preferences).
- The user's filesystem outside the app's own data directory.
- The integrity of the renderer UI and the desktop shell.
- No server-side secrets, API keys, accounts, or analytics identifiers are stored by the app.

### Adversaries and inputs considered

- A malicious or tampered **backup JSON** file supplied to Restore.
- Malicious **YouTube URLs, video/playlist IDs, titles, author names, or artwork URLs** returned by third-party metadata services or embedded player responses.
- A compromised or malicious remote **metadata or embed response**.
- A local attacker with access to the user's Windows profile or app data.
- A network attacker between the app and third-party services.

### Trust boundaries and controls

1. **Renderer to Rust (Tauri IPC).** The renderer is treated as untrusted for native capabilities. Only three custom commands are registered; no filesystem, shell, dialog, or HTTP plugin permissions are granted in `src-tauri/capabilities/default.json`.
   - `fetch_youtube_metadata` accepts only a `kind` (`video` or `playlist`) and an ID matching `[A-Za-z0-9_-]{1,128}`. Rust constructs the URL from a fixed host allowlist and rejects anything else. Requests use a dedicated user agent, timeouts, limited redirects, a 256 KiB response cap, and return only `title` and `author`.
   - `save_text_file` shows a native save dialog, sanitizes the suggested filename to a leaf name, and writes only after the user confirms the destination.
   - `export_audio_files` shows a native folder picker, rejects more than 500 files, sanitizes each filename to a leaf name, avoids overwriting existing files, and writes only into the chosen folder. The renderer cannot pass a destination path.
2. **Content Security Policy.** The production CSP restricts scripts to the app and YouTube's IFrame API hosts, frames to YouTube, images to the app, data/blob URLs, and `https://i.ytimg.com`, media to the app and blob URLs, and blocks objects, forms, base changes, and third-party framing. Inline scripts and inline event handler attributes are not used. `style-src` still allows `'unsafe-inline'` because the UI sets inline styles; Tauri's automatic nonce/hash injection into `style-src` is disabled for that directive only, otherwise inline style attributes would stop working.
3. **Untrusted text and URLs.** Titles, authors, and errors are inserted via `escapeHtml` or `textContent`. Artwork URLs are accepted only when they are HTTPS on `i.ytimg.com`; otherwise a generated YouTube thumbnail or a text fallback is used. Thumbnail failures are handled by a capture-phase `error` listener instead of inline `onerror` attributes. YouTube URL parsing accepts only known YouTube hosts and YouTube-shaped IDs.
4. **Backup restore.** A backup is untrusted input. Before merging, restore validates YouTube IDs and URL hosts, truncates long text, clamps numeric fields and BPM, ignores negative counters, verifies playlist track references against tracks that actually exist, and drops local entries that do not match an existing local file. Restore never writes files and never deletes existing data. Backup files over 20 MB are rejected.
5. **Remote content isolation.** YouTube playback happens in a cross-origin iframe governed by the browser's same-origin policy and YouTube's own CSP. The app cannot read video/audio bytes, and the iframe cannot access the app DOM. Playlist import uses an off-screen YouTube player element that is removed after use.
6. **Data at rest.** Library data lives in IndexedDB and `localStorage` inside the WebView2 profile, protected by the user's Windows profile permissions rather than app-level encryption. Exported backups are plain JSON. The app writes native files only through explicit user dialogs.

## Residual risks and limitations

- `style-src 'unsafe-inline'` remains necessary for the current UI. Inline styles are not used for script execution, but this is weaker than a style-nonce-only policy.
- Third-party services (noembed, YouTube/Google, `i.ytimg.com`) are outside the project's control. Their availability, content, and privacy practices can change. YouTube metadata and embedded playback are inherently network-dependent.
- The `script-src` allowlist includes `https://www.youtube.com` and `https://s.ytimg.com` because the YouTube IFrame API loads its widget script from YouTube hosts.
- YouTube playlist enumeration relies on the IFrame Player API's `getPlaylist`, which is not a documented public API. A YouTube change could break playlist import, and public distribution should be reviewed against YouTube's Terms of Service.
- Windows code signing is not configured in this repository. Unsigned binaries can be tampered with in transit and trigger SmartScreen warnings; see [RELEASE.md](RELEASE.md).
- Dependencies and the Rust toolchain can contain vulnerabilities. Run `npm audit` and `cargo audit` before releases.
- This document describes controls and residual risks; it is not a guarantee that the software is free of vulnerabilities.

## Hardening checklist for contributors

- Do not add inline `<script>`, `on*` attributes, or `eval`/`new Function`.
- Do not bypass `escapeHtml` for titles, authors, URLs, or error messages.
- Keep the Tauri command list minimal; validate all arguments in Rust.
- Do not add remote origins to the CSP without a concrete need and a review of the trust impact.
- Add or update tests under `tests/` (and Rust unit tests in `src-tauri/src/lib.rs`) when changing validation or sanitization.
