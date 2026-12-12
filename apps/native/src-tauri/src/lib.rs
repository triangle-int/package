// The native shell around the game. The game itself is the live web app at
// play.packagegame.com (see tauri.conf.json): web deploys reach phones at once,
// and this shell only adds what a browser can't do well: push, haptics, opening
// links in the system browser.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_haptics::init())
        .plugin(tauri_plugin_notifications::init())
        .run(tauri::generate_context!())
        .expect("error while running Package");
}
