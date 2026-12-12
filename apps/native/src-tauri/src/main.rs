// Desktop entry point (only used for `tauri dev` on a computer); phones start in lib.rs.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    package_native_lib::run()
}
