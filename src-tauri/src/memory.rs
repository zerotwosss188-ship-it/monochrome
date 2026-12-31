//! WebView2 memory tuning and background suspension.
//!
//! On Windows the main webview is placed on the low-memory target level, unused
//! browser profile features are disabled, and a hidden/idle webview is suspended
//! (`TrySuspend`) so its renderer can release memory. Playback never suspends:
//! the page reports playback activity through `set_playback_active`.

use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Manager};

const MAIN_WINDOW: &str = "main";

const ACTIVE: u8 = 0;
const SUSPENDING: u8 = 1;
const SUSPENDED: u8 = 2;
const ACTIVE_HIDDEN: u8 = 3;

static LIFECYCLE: AtomicU8 = AtomicU8::new(ACTIVE);

/// Applies startup WebView2 memory and profile settings.
pub fn configure_webview(window: &tauri::WebviewWindow) {
    #[cfg(target_os = "windows")]
    platform::configure(window);
    #[cfg(not(target_os = "windows"))]
    let _ = window;
}

/// Schedules suspension when the main window is hidden and nothing is playing.
/// Safe to call repeatedly; the state machine coalesces duplicate requests.
pub fn suspend_if_idle(app: &AppHandle) {
    #[cfg(target_os = "windows")]
    platform::suspend(app);
    #[cfg(not(target_os = "windows"))]
    let _ = app;
}

/// Resumes a suspended or hidden webview without changing window visibility.
pub fn resume_if_needed(app: &AppHandle) {
    #[cfg(target_os = "windows")]
    platform::resume_if_needed(app);
    #[cfg(not(target_os = "windows"))]
    let _ = app;
}

/// Runs `action` after the webview has been resumed. When the webview is already
/// active the action runs immediately on the calling thread.
pub fn resume_then<F>(app: &AppHandle, action: F)
where
    F: FnOnce() + Send + 'static,
{
    if LIFECYCLE.load(Ordering::SeqCst) == ACTIVE {
        action();
        return;
    }

    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        action();
        return;
    };

    // Keep the action retrievable in case scheduling the webview task fails.
    let slot = Arc::new(Mutex::new(Some(action)));
    let slot_in = Arc::clone(&slot);
    let result = window.with_webview(move |webview| {
        #[cfg(target_os = "windows")]
        platform::resume_platform(&webview);
        #[cfg(not(target_os = "windows"))]
        let _ = &webview;
        if let Some(action) = slot_in.lock().ok().and_then(|mut guard| guard.take()) {
            action();
        }
    });
    if result.is_err() {
        if let Some(action) = slot.lock().ok().and_then(|mut guard| guard.take()) {
            action();
        }
    }
}

/// Records whether audio/video is currently playing. When playback stops while
/// the window is hidden, the webview is suspended.
pub fn on_playback_active_changed(app: &AppHandle, active: bool) {
    if active {
        resume_if_needed(app);
    } else {
        suspend_if_idle(app);
    }
}

#[tauri::command]
pub fn set_playback_active(
    app: AppHandle,
    state: tauri::State<'_, crate::tray::DesktopState>,
    active: bool,
) -> bool {
    state.set_playback_active(active);
    on_playback_active_changed(&app, active);
    active
}

#[cfg(target_os = "windows")]
mod platform {
    use super::*;
    use tauri::Manager;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Profile6, ICoreWebView2_13, ICoreWebView2_19, ICoreWebView2_3,
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
    };
    use webview2_com::TrySuspendCompletedHandler;
    use windows_core::Interface as _;

    pub fn configure(window: &tauri::WebviewWindow) {
        let _ = window.with_webview(|webview| {
            let controller = webview.controller();
            let Ok(core) = (unsafe { controller.CoreWebView2() }) else {
                return;
            };

            if let Ok(core19) = core.cast::<ICoreWebView2_19>() {
                let _ = unsafe {
                    core19.SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW)
                };
            }

            if let Ok(settings) = unsafe { core.Settings() } {
                let _ = unsafe { settings.SetIsStatusBarEnabled(false) };
            }

            if let Ok(core13) = core.cast::<ICoreWebView2_13>() {
                if let Ok(profile) = unsafe { core13.Profile() } {
                    if let Ok(profile6) = profile.cast::<ICoreWebView2Profile6>() {
                        let _ = unsafe { profile6.SetIsGeneralAutofillEnabled(false) };
                        let _ = unsafe { profile6.SetIsPasswordAutosaveEnabled(false) };
                    }
                }
            }
        });
    }

    pub fn resume_platform(webview: &tauri::webview::PlatformWebview) {
        let controller = webview.controller();
        let Ok(core) = (unsafe { controller.CoreWebView2() }) else {
            LIFECYCLE.store(ACTIVE, Ordering::SeqCst);
            return;
        };
        let was_hidden = LIFECYCLE.swap(ACTIVE, Ordering::SeqCst) != ACTIVE;
        if was_hidden {
            if let Ok(core3) = core.cast::<ICoreWebView2_3>() {
                let _ = unsafe { core3.Resume() };
                // Resume restores the target level to Normal. Set it back to Low
                // so idle trimming behaves the same before and after a tray restore.
                if let Ok(core19) = core.cast::<ICoreWebView2_19>() {
                    let _ = unsafe {
                        core19.SetMemoryUsageTargetLevel(
                            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
                        )
                    };
                }
            }
        }
        let _ = unsafe { controller.SetIsVisible(true) };
    }

    pub fn resume_if_needed(app: &AppHandle) {
        if LIFECYCLE.load(Ordering::SeqCst) == ACTIVE {
            return;
        }
        let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
            return;
        };
        if window
            .with_webview(|webview| resume_platform(&webview))
            .is_err()
        {
            LIFECYCLE.store(ACTIVE, Ordering::SeqCst);
        }
    }

    pub fn suspend(app: &AppHandle) {
        let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
            return;
        };
        let app = app.clone();
        let _ = window.with_webview(move |webview| {
            let state = app.state::<crate::tray::DesktopState>();
            let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
                return;
            };
            if state.is_playback_active() || window.is_visible().unwrap_or(true) {
                return;
            }

            let current = LIFECYCLE.load(Ordering::SeqCst);
            if current != ACTIVE && current != ACTIVE_HIDDEN {
                return;
            }
            if LIFECYCLE
                .compare_exchange(current, SUSPENDING, Ordering::SeqCst, Ordering::SeqCst)
                .is_err()
            {
                return;
            }

            let controller = webview.controller();
            let Ok(core) = (unsafe { controller.CoreWebView2() }) else {
                LIFECYCLE.store(ACTIVE_HIDDEN, Ordering::SeqCst);
                return;
            };
            let Ok(core3) = core.cast::<ICoreWebView2_3>() else {
                LIFECYCLE.store(ACTIVE, Ordering::SeqCst);
                return;
            };

            let _ = unsafe { controller.SetIsVisible(false) };
            let handler = TrySuspendCompletedHandler::create(Box::new(|hr, suspended| {
                let next = if hr.is_ok() && suspended {
                    SUSPENDED
                } else {
                    ACTIVE_HIDDEN
                };
                let _ = LIFECYCLE.compare_exchange(
                    SUSPENDING,
                    next,
                    Ordering::SeqCst,
                    Ordering::SeqCst,
                );
                Ok(())
            }));
            if unsafe { core3.TrySuspend(&handler) }.is_err() {
                let _ = LIFECYCLE.compare_exchange(
                    SUSPENDING,
                    ACTIVE_HIDDEN,
                    Ordering::SeqCst,
                    Ordering::SeqCst,
                );
            }
        });
    }
}
