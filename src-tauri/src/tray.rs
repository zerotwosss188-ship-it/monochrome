//! System tray icon, tray menu and close-to-tray preference.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

const TRAY_ID: &str = "main-tray";
const TRAY_SHOW: &str = "tray-show";
const TRAY_PLAY_PAUSE: &str = "tray-play-pause";
const TRAY_PREVIOUS: &str = "tray-previous";
const TRAY_NEXT: &str = "tray-next";
const TRAY_QUIT: &str = "tray-quit";

/// Process-wide desktop behavior flags shared by window event handlers.
pub struct DesktopState {
    close_to_tray: AtomicBool,
    quitting: AtomicBool,
    playback_active: AtomicBool,
}

impl Default for DesktopState {
    fn default() -> Self {
        Self {
            close_to_tray: AtomicBool::new(true),
            quitting: AtomicBool::new(false),
            playback_active: AtomicBool::new(false),
        }
    }
}

impl DesktopState {
    pub fn close_to_tray(&self) -> bool {
        self.close_to_tray.load(Ordering::SeqCst)
    }

    pub fn set_close_to_tray(&self, enabled: bool) {
        self.close_to_tray.store(enabled, Ordering::SeqCst);
    }

    pub fn is_quitting(&self) -> bool {
        self.quitting.load(Ordering::SeqCst)
    }

    pub fn begin_quit(&self) {
        self.quitting.store(true, Ordering::SeqCst);
    }

    pub fn is_playback_active(&self) -> bool {
        self.playback_active.load(Ordering::SeqCst)
    }

    pub fn set_playback_active(&self, active: bool) {
        self.playback_active.store(active, Ordering::SeqCst);
    }
}

/// JavaScript dispatched into the main webview for tray playback commands.
pub fn tray_action_script(action: &str) -> String {
    format!("window.dispatchEvent(new CustomEvent('monochrome-tray', {{ detail: '{action}' }}));")
}

pub fn show_main_window(app: &AppHandle) {
    let handle = app.clone();
    crate::memory::resume_then(app, move || {
        if let Some(window) = handle.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    });
}

fn send_tray_action(app: &AppHandle, action: &str) {
    let script = tray_action_script(action);
    let handle = app.clone();
    crate::memory::resume_then(app, move || {
        if let Some(window) = handle.get_webview_window("main") {
            let _ = window.eval(script);
        }
    });
}

fn quit(app: &AppHandle) {
    app.state::<DesktopState>().begin_quit();
    app.exit(0);
}

pub fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let show_item = MenuItem::with_id(app, TRAY_SHOW, "Show Monochrome", true, None::<&str>)?;
    let play_item = MenuItem::with_id(app, TRAY_PLAY_PAUSE, "Play / Pause", true, None::<&str>)?;
    let previous_item = MenuItem::with_id(app, TRAY_PREVIOUS, "Previous", true, None::<&str>)?;
    let next_item = MenuItem::with_id(app, TRAY_NEXT, "Next", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, TRAY_QUIT, "Quit", true, None::<&str>)?;
    let separator_a = PredefinedMenuItem::separator(app)?;
    let separator_b = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(
        app,
        &[
            &show_item,
            &separator_a,
            &play_item,
            &previous_item,
            &next_item,
            &separator_b,
            &quit_item,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Monochrome")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            TRAY_SHOW => show_main_window(app),
            TRAY_PLAY_PAUSE => send_tray_action(app, "play-pause"),
            TRAY_PREVIOUS => send_tray_action(app, "previous"),
            TRAY_NEXT => send_tray_action(app, "next"),
            TRAY_QUIT => quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    builder.build(app)?;
    Ok(())
}

/// Updates whether closing the main window hides it to the tray (default) or exits.
#[tauri::command]
pub fn set_close_to_tray(
    state: tauri::State<'_, DesktopState>,
    enabled: bool,
) -> Result<bool, String> {
    state.set_close_to_tray(enabled);
    Ok(enabled)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_state_defaults_to_closing_into_tray() {
        let state = DesktopState::default();
        assert!(state.close_to_tray());
        assert!(!state.is_quitting());
        assert!(!state.is_playback_active());
        state.set_close_to_tray(false);
        assert!(!state.close_to_tray());
        state.set_playback_active(true);
        assert!(state.is_playback_active());
        state.set_playback_active(false);
        assert!(!state.is_playback_active());
        state.begin_quit();
        assert!(state.is_quitting());
    }

    #[test]
    fn builds_tray_action_event_script() {
        assert_eq!(
            tray_action_script("play-pause"),
            "window.dispatchEvent(new CustomEvent('monochrome-tray', { detail: 'play-pause' }));"
        );
        assert!(tray_action_script("next").contains("detail: 'next'"));
    }
}
