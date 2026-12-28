// APEX 5.0 / 5.7 — shared entry point for desktop and mobile.
//
// APEX is a self-contained web application. The Rust side hosts it in a
// native window. 5.7 adds two desktop-only things:
//   * Windows notifications for Daily Target reminders (the notification
//     plugin; the app asks for permission before showing any);
//   * a system-tray icon. Closing the window hides APEX to the tray, so
//     reminders keep working; "Quit APEX" in the tray menu ends it.
// All user data stays inside the webview's own storage.

#[cfg(desktop)]
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, WindowEvent,
};

#[cfg(desktop)]
fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    // Hidden in the tray, APEX is still running: opening it again shows the
    // same window instead of starting a second copy that would write to the
    // same storage. Registered first, as the plugin requires.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)));

    let builder = builder.plugin(tauri_plugin_notification::init());

    #[cfg(desktop)]
    let builder = builder
        .setup(|app| {
            let open = MenuItem::with_id(app, "open", "Open APEX", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit APEX", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            let mut tray = TrayIconBuilder::with_id("apex-tray")
                .tooltip("APEX")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_main(app),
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
                        show_main(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the main window hides it to the tray instead of quitting.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    let _ = window.hide();
                    api.prevent_close();
                }
            }
        });

    builder
        .run(tauri::generate_context!())
        .expect("error while running APEX");
}
