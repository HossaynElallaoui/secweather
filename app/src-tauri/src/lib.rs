use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager,
};

mod live;

/// Hidden startup flag used by the autostart entry so the app launches to the
/// tray instead of stealing focus while the user signs in.
const HIDDEN_FLAG: &str = "--hidden";

#[tauri::command]
fn show_main(app: tauri::AppHandle) {
    show_main_window(&app);
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

/// Enable/disable the Rust-side Live fetcher (CISA KEV + RSS every ~5 min).
#[tauri::command]
fn set_live_mode(app: tauri::AppHandle, enabled: bool) {
    live::set_enabled(app, enabled);
}

/// Fetch direct Live sources once (Refresh button in Live mode).
#[tauri::command]
async fn fetch_live_now() -> Vec<serde_json::Value> {
    live::fetch_now().await
}

/// Show the widget on the main thread and re-apply its tool-window/bottom
/// styles. tao rewrites the Win32 extended style on every show/hide, which
/// would otherwise put the widget back on the taskbar and Alt+Tab.
#[tauri::command]
fn show_widget(app: tauri::AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(window) = handle.get_webview_window("widget") {
            let _ = window.show();
            prepare_widget_window(&window);
            #[cfg(not(windows))]
            {
                let _ = window.set_always_on_bottom(true);
            }
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![HIDDEN_FLAG]),
        ))
        .plugin(tauri_plugin_sql::Builder::default().build())
        .invoke_handler(tauri::generate_handler![show_main, quit_app, show_widget, set_live_mode, fetch_live_now])
        .setup(|app| {
            let show = MenuItem::with_id(app, "show", "Show SecWeather", true, None::<&str>)?;
            let refresh = MenuItem::with_id(app, "refresh", "Refresh now", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &refresh, &quit])?;

            let icon = app
                .default_window_icon()
                .cloned()
                .ok_or("missing default window icon")?;

            TrayIconBuilder::with_id("main")
                .icon(icon)
                .menu(&menu)
                .show_menu_on_left_click(false)
                .tooltip("SecWeather")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main_window(app),
                    "refresh" => {
                        show_main_window(app);
                        let _ = app.emit("secweather://refresh", ());
                    }
                    "quit" => app.exit(0),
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
                })
                .build(app)?;

            if let Some(widget) = app.get_webview_window("widget") {
                prepare_widget_window(&widget);
            }

            if std::env::args().any(|argument| argument == HIDDEN_FLAG) {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            } else if let Some(window) = app.get_webview_window("main") {
                // A fresh launch must land visible and restored (transparent
                // windows can otherwise come up minimized on some setups).
                let _ = window.show();
                let _ = window.unminimize();
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // Keep the collector running in the tray; Quit lives in the
                // tray menu so closing the window never silently stops checks.
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running SecWeather");
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Mark the widget as a tool window. `skipTaskbar` only deletes the taskbar
/// tab on Windows, so this also removes it from Alt+Tab. Tool windows are a
/// closer match for a desktop widget than a normal top-level window.
/// The widget is also pushed to the bottom of the z-order here because tao's
/// `alwaysOnBottom` flag is not re-applied by `show()` on Windows.
#[cfg(windows)]
fn prepare_widget_window(window: &tauri::WebviewWindow) {
    use std::ffi::c_void;

    type Hwnd = *mut c_void;
    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_TOOLWINDOW: isize = 0x0000_0080;
    const WS_EX_APPWINDOW: isize = 0x0004_0000;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_FRAMECHANGED: u32 = 0x0020;

    #[link(name = "user32")]
    extern "system" {
        fn GetWindowLongPtrW(hwnd: Hwnd, index: i32) -> isize;
        fn SetWindowLongPtrW(hwnd: Hwnd, index: i32, value: isize) -> isize;
        fn SetWindowPos(
            hwnd: Hwnd,
            insert_after: Hwnd,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            flags: u32,
        ) -> i32;
        fn GetShellWindow() -> Hwnd;
    }

    if let Ok(hwnd) = window.hwnd() {
        let raw = hwnd.0 as Hwnd;
        let bottom = 1isize as Hwnd;
        unsafe {
            let style = GetWindowLongPtrW(raw, GWL_EXSTYLE);
            let next = (style | WS_EX_TOOLWINDOW) & !WS_EX_APPWINDOW;
            SetWindowLongPtrW(raw, GWL_EXSTYLE, next);

            // HWND_BOTTOM keeps the widget below normal windows. On Windows 11
            // that also drops it below the Progman desktop, so move the shell
            // window to the bottom as well. Result: desktop < widget < apps.
            SetWindowPos(
                raw,
                bottom,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
            let shell = GetShellWindow();
            if !shell.is_null() && shell != raw {
                SetWindowPos(
                    shell,
                    bottom,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
            }
        }
    }
}

#[cfg(not(windows))]
fn prepare_widget_window(_window: &tauri::WebviewWindow) {}
