mod overlay;
mod screensaver;
mod wallpaper;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        // App-defined commands need no capability entry in Tauri 2; the
        // default capability (core:default + opener:default) covers both the
        // main window and the screensaver overlay window, which needs the
        // core event permissions to receive realtime task updates.
        .invoke_handler(tauri::generate_handler![
            wallpaper::set_wallpaper,
            screensaver::open_screensaver_settings,
            overlay::show_screensaver_window,
            overlay::hide_screensaver_window,
            overlay::get_idle_time_ms
        ])
        .run(tauri::generate_context!())
        .expect("error while running YoloDay desktop");
}
