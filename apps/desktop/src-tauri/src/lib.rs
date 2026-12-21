mod screensaver;
mod wallpaper;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        // App-defined commands need no capability entry in Tauri 2; the
        // default capability (core:default + opener:default) is unchanged.
        .invoke_handler(tauri::generate_handler![
            wallpaper::set_wallpaper,
            screensaver::get_screensaver_settings,
            screensaver::set_lock_when_idle,
            screensaver::set_screensaver_idle_delay,
            screensaver::open_screensaver_settings
        ])
        .run(tauri::generate_context!())
        .expect("error while running YoloDay desktop");
}
