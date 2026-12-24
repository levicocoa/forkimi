#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

mod discord;

use tauri::Manager;

fn main() {
    tauri::Builder::default()
        .manage(discord::PresenceState::default())
        .invoke_handler(tauri::generate_handler![
            discord::set_presence,
            discord::clear_presence
        ])
        .build(tauri::generate_context!())
        .expect("failed to start VANTA")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<discord::PresenceState>().shutdown();
            }
        });
}
