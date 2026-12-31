use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use tauri::Manager;

mod autostart;
mod memory;
mod tray;

const METADATA_TIMEOUT_SECS: u64 = 8;
const METADATA_CONNECT_TIMEOUT_SECS: u64 = 4;
const MAX_METADATA_BYTES: usize = 256 * 1024;
const MAX_EXPORT_FILES: usize = 500;
const USER_AGENT: &str = "Monochrome/1.0 (desktop music player; metadata lookup)";

#[derive(Debug, Serialize, PartialEq, Eq)]
struct YouTubeMetadata {
    title: String,
    author: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportFile {
    name: String,
    data_base64: String,
}

fn is_valid_youtube_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Builds the metadata URL from a fixed host allowlist. The renderer cannot pass
/// arbitrary URLs, only a kind and a validated YouTube id.
fn metadata_url(kind: &str, id: &str) -> Result<String, String> {
    if !is_valid_youtube_id(id) {
        return Err("Invalid YouTube id".to_string());
    }
    match kind {
        "video" => Ok(format!(
            "https://noembed.com/embed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D{id}"
        )),
        "playlist" => Ok(format!(
            "https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fplaylist%3Flist%3D{id}&format=json"
        )),
        _ => Err("Unsupported metadata kind".to_string()),
    }
}

fn sanitize_file_name(input: &str, fallback: &str) -> String {
    let base = input.rsplit(['/', '\\']).next().unwrap_or(input);
    let cleaned: String = base
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'))
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.chars().take(120).collect()
    }
}

fn unique_export_path(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let path = Path::new(name);
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("track");
    let ext = path.extension().and_then(|s| s.to_str());
    for n in 1..10_000u32 {
        let candidate_name = match ext {
            Some(ext) => format!("{stem} ({n}).{ext}"),
            None => format!("{stem} ({n})"),
        };
        let candidate = dir.join(candidate_name);
        if !candidate.exists() {
            return candidate;
        }
    }
    dir.join(format!("{stem}-{}", std::process::id()))
}

fn summarize_metadata(body: &[u8]) -> Option<YouTubeMetadata> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let title = value.get("title")?.as_str()?.trim();
    if title.is_empty() {
        return None;
    }
    let author = value
        .get("author_name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("YouTube");
    Some(YouTubeMetadata {
        title: title.chars().take(200).collect(),
        author: author.chars().take(100).collect(),
    })
}

async fn fetch_metadata(kind: &str, id: &str) -> Result<Option<YouTubeMetadata>, String> {
    let url = metadata_url(kind, id)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(METADATA_TIMEOUT_SECS))
        .connect_timeout(Duration::from_secs(METADATA_CONNECT_TIMEOUT_SECS))
        .redirect(reqwest::redirect::Policy::limited(2))
        .user_agent(USER_AGENT)
        .build()
        .map_err(|_| "Could not start metadata request".to_string())?;

    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|_| "Metadata request failed".to_string())?;
    if !response.status().is_success() {
        return Ok(None);
    }
    if response.content_length().unwrap_or(0) as usize > MAX_METADATA_BYTES {
        return Ok(None);
    }

    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Could not read metadata response".to_string())?
    {
        if body.len() + chunk.len() > MAX_METADATA_BYTES {
            return Ok(None);
        }
        body.extend_from_slice(&chunk);
    }

    Ok(summarize_metadata(&body))
}

/// Fetches title/author for a YouTube video (noembed) or playlist (YouTube oEmbed).
#[tauri::command]
async fn fetch_youtube_metadata(kind: String, id: String) -> Result<Option<YouTubeMetadata>, String> {
    fetch_metadata(&kind, &id).await
}

/// Shows a native save dialog and writes UTF-8 text (JSON backups) to the chosen path.
#[tauri::command]
async fn save_text_file(
    window: tauri::WebviewWindow,
    suggested_name: String,
    contents: String,
) -> Result<Option<String>, String> {
    let file_name = sanitize_file_name(&suggested_name, "monochrome-backup.json");
    let dialog = rfd::AsyncFileDialog::new()
        .set_title("Save Monochrome backup")
        .set_file_name(&file_name)
        .add_filter("JSON backup", &["json"])
        .set_parent(&window);
    let Some(handle) = dialog.save_file().await else {
        return Ok(None);
    };
    handle
        .write(contents.as_bytes())
        .await
        .map_err(|e| format!("Could not save backup: {e}"))?;
    Ok(Some(handle.path().to_string_lossy().into_owned()))
}

/// Lets the user pick a folder once, then writes the exported local audio files there.
#[tauri::command]
async fn export_audio_files(
    window: tauri::WebviewWindow,
    files: Vec<ExportFile>,
) -> Result<Option<usize>, String> {
    if files.is_empty() {
        return Ok(Some(0));
    }
    if files.len() > MAX_EXPORT_FILES {
        return Err(format!("Too many files selected (limit {MAX_EXPORT_FILES})"));
    }

    let dialog = rfd::AsyncFileDialog::new()
        .set_title("Choose a folder for exported audio")
        .set_parent(&window);
    let Some(folder) = dialog.pick_folder().await else {
        return Ok(None);
    };
    let dir = folder.path().to_path_buf();
    let decoder = base64::engine::general_purpose::STANDARD;
    let mut saved = 0usize;

    for file in files {
        let name = sanitize_file_name(&file.name, "track.bin");
        let bytes = decoder
            .decode(file.data_base64.as_bytes())
            .map_err(|_| format!("Export failed: invalid audio data for {name}"))?;
        let path = unique_export_path(&dir, &name);
        fs::write(&path, bytes).map_err(|e| format!("Could not write {name}: {e}"))?;
        saved += 1;
    }

    Ok(Some(saved))
}

/// Injected into the main webview to report real OS window focus. WebView2's
/// `document.hasFocus()` can report true when the app launches unfocused.
fn focus_event_script(focused: bool) -> String {
    format!(
        "window.__MONOCHROME_NATIVE_FOCUS__ = {focused}; window.dispatchEvent(new CustomEvent('monochrome-focus', {{ detail: {focused} }}));"
    )
}

/// Tauri's `WindowEvent::Focused` misses activation when the WebView2 child holds
/// keyboard focus, so on Windows we track the real OS foreground window instead.
#[cfg(target_os = "windows")]
mod foreground {
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU8, Ordering};
    use std::sync::OnceLock;
    use std::time::Duration;
    use tauri::{AppHandle, Manager};

    type Hwnd = *mut c_void;
    type WinEventProc =
        unsafe extern "system" fn(*mut c_void, u32, Hwnd, i32, i32, u32, u32);
    const EVENT_SYSTEM_FOREGROUND: u32 = 0x0003;
    const WINEVENT_OUTOFCONTEXT: u32 = 0x0000;
    // WinEvents occasionally miss activations (observed for the first activation
    // after launch), so a cheap foreground check backs up the event hook.
    const FOCUS_POLL_INTERVAL: Duration = Duration::from_millis(200);
    const UNKNOWN: u8 = 0;
    const BLURRED: u8 = 1;
    const FOCUSED: u8 = 2;

    static MAIN_HWND: AtomicIsize = AtomicIsize::new(0);
    static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
    static PAGE_READY: AtomicBool = AtomicBool::new(false);
    static LAST_REPORTED: AtomicU8 = AtomicU8::new(UNKNOWN);

    #[link(name = "user32")]
    extern "system" {
        fn SetWinEventHook(
            event_min: u32,
            event_max: u32,
            module: *mut c_void,
            callback: WinEventProc,
            process_id: u32,
            thread_id: u32,
            flags: u32,
        ) -> *mut c_void;
        fn GetForegroundWindow() -> Hwnd;
    }

    fn report_focus(focused: bool, force: bool) {
        let code = if focused { FOCUSED } else { BLURRED };
        let previous = LAST_REPORTED.swap(code, Ordering::SeqCst);
        if !force && previous == code {
            return;
        }
        if let Some(app) = APP_HANDLE.get() {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.eval(super::focus_event_script(focused));
            }
        }
    }

    fn sync_from_os(force: bool) {
        if !force && !PAGE_READY.load(Ordering::SeqCst) {
            return;
        }
        let main = MAIN_HWND.load(Ordering::SeqCst) as Hwnd;
        let focused = !main.is_null() && unsafe { GetForegroundWindow() == main };
        report_focus(focused, force);
    }

    unsafe extern "system" fn on_foreground_changed(
        _hook: *mut c_void,
        event: u32,
        _hwnd: Hwnd,
        _object_id: i32,
        _child_id: i32,
        _event_thread: u32,
        _event_time: u32,
    ) {
        if event == EVENT_SYSTEM_FOREGROUND {
            sync_from_os(false);
        }
    }

    pub fn install(app: &tauri::App, window: &tauri::WebviewWindow) -> tauri::Result<()> {
        let hwnd = window.hwnd()?;
        MAIN_HWND.store(hwnd.0 as isize, Ordering::SeqCst);
        let _ = APP_HANDLE.set(app.handle().clone());
        // The hook lasts for the whole process. Out-of-context events are delivered
        // on this (the main) thread's message loop, which Tauri already pumps.
        unsafe {
            SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND,
                EVENT_SYSTEM_FOREGROUND,
                std::ptr::null_mut(),
                on_foreground_changed,
                0,
                0,
                WINEVENT_OUTOFCONTEXT,
            );
        }
        // Blocks do not keep the process alive after the main thread returns.
        let _ = std::thread::Builder::new()
            .name("monochrome-focus".into())
            .spawn(|| loop {
                std::thread::sleep(FOCUS_POLL_INTERVAL);
                sync_from_os(false);
            });
        Ok(())
    }

    pub fn on_page_loaded() {
        PAGE_READY.store(true, Ordering::SeqCst);
        sync_from_os(true);
    }
}

fn report_initial_focus(window: &tauri::WebviewWindow) {
    #[cfg(target_os = "windows")]
    {
        let _ = window;
        foreground::on_page_loaded();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let focused = window.is_focused().unwrap_or(false);
        let _ = window.eval(focus_event_script(focused));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(tray::DesktopState::default())
        .setup(|app| {
            tray::build_tray(app)?;
            if let Some(window) = app.get_webview_window("main") {
                #[cfg(target_os = "windows")]
                foreground::install(app, &window)?;
                #[cfg(not(target_os = "windows"))]
                {
                    let event_window = window.clone();
                    window.on_window_event(move |event| {
                        if let tauri::WindowEvent::Focused(focused) = event {
                            let _ = event_window.eval(focus_event_script(*focused));
                        }
                    });
                }
                memory::configure_webview(&window);
                // The window is created hidden so autostart launches (`--minimized`)
                // stay in the tray; normal launches show it immediately.
                let start_minimized = std::env::args_os()
                    .any(|arg| arg == std::ffi::OsStr::new(autostart::START_MINIMIZED_ARG));
                if !start_minimized {
                    let _ = window.show();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() != "main" {
                    return;
                }
                let prefs = window.state::<tray::DesktopState>();
                if prefs.close_to_tray() && !prefs.is_quitting() {
                    api.prevent_close();
                    let _ = window.hide();
                    memory::suspend_if_idle(window.app_handle());
                }
            }
        })
        .on_page_load(|webview, payload| {
            if webview.label() == "main"
                && payload.event() == tauri::webview::PageLoadEvent::Finished
            {
                if let Some(window) = webview.app_handle().get_webview_window("main") {
                    report_initial_focus(&window);
                }
            }
        })
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::show_main_window(app);
        }))
        .invoke_handler(tauri::generate_handler![
            save_text_file,
            export_audio_files,
            fetch_youtube_metadata,
            autostart::get_autostart_enabled,
            autostart::set_autostart_enabled,
            tray::set_close_to_tray,
            memory::set_playback_active
        ])
        .run(tauri::generate_context!())
        .expect("error while running Monochrome");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_valid_focus_events() {
        let blurred = focus_event_script(false);
        assert!(blurred.contains("__MONOCHROME_NATIVE_FOCUS__ = false"));
        assert!(blurred.contains("detail: false"));
        let focused = focus_event_script(true);
        assert!(focused.contains("__MONOCHROME_NATIVE_FOCUS__ = true"));
        assert!(focused.contains("detail: true"));
    }

    #[test]
    fn validates_youtube_ids() {
        assert!(is_valid_youtube_id("dQw4w9WgXcQ"));
        assert!(is_valid_youtube_id("PL123_abc-DEF"));
        assert!(!is_valid_youtube_id(""));
        assert!(!is_valid_youtube_id("abc&format=json"));
        assert!(!is_valid_youtube_id("abc/../def"));
        assert!(!is_valid_youtube_id(&"a".repeat(129)));
    }

    #[test]
    fn builds_only_allowlisted_metadata_urls() {
        let video = metadata_url("video", "dQw4w9WgXcQ").unwrap();
        assert!(video.starts_with("https://noembed.com/embed?url="));
        assert!(video.ends_with("dQw4w9WgXcQ"));

        let playlist = metadata_url("playlist", "PL123").unwrap();
        assert!(playlist.starts_with("https://www.youtube.com/oembed?url="));
        assert!(playlist.ends_with("PL123&format=json"));

        assert!(metadata_url("video", "x&url=https://evil.example").is_err());
        assert!(metadata_url("http://evil.example", "abc").is_err());
        assert!(metadata_url("", "abc").is_err());
    }

    #[test]
    fn parses_metadata_responses() {
        let meta = summarize_metadata(br#"{"title":" My Song ","author_name":"Artist"}"#).unwrap();
        assert_eq!(meta, YouTubeMetadata { title: "My Song".into(), author: "Artist".into() });
        let fallback = summarize_metadata(br#"{"title":"Only Title"}"#).unwrap();
        assert_eq!(fallback.author, "YouTube");
        assert!(summarize_metadata(br#"{"title":"   "}"#).is_none());
        assert!(summarize_metadata(b"not json").is_none());
    }

    #[test]
    fn sanitizes_file_names_without_paths() {
        assert_eq!(sanitize_file_name("../../evil.mp3", "track.bin"), "evil.mp3");
        assert_eq!(sanitize_file_name("a<b>c:d\"e|f?g*h.mp3", "track.bin"), "abcdefgh.mp3");
        assert_eq!(sanitize_file_name("...", "fallback"), "fallback");
        assert_eq!(sanitize_file_name("", "fallback"), "fallback");
    }

    #[test]
    fn avoids_overwriting_exports() {
        let dir = std::env::temp_dir().join(format!("monochrome-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let first = dir.join("song.mp3");
        fs::write(&first, b"1").unwrap();
        let next = unique_export_path(&dir, "song.mp3");
        assert_eq!(next.file_name().unwrap().to_string_lossy(), "song (1).mp3");
        fs::write(&next, b"2").unwrap();
        let third = unique_export_path(&dir, "song.mp3");
        assert_eq!(third.file_name().unwrap().to_string_lossy(), "song (2).mp3");
        let _ = fs::remove_dir_all(&dir);
    }
}
