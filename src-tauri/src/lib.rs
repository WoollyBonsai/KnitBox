mod cloudflare;
mod db;
mod models;
mod pty;

use std::collections::HashMap;
use tauri::{AppHandle, Manager, State};

use db::Database;
use models::{
    AppInfo, CloudflareStatus, CreateHostInput, CreateTunnelInput, HostEntry, HostGroup,
    TunnelProfile,
};
use pty::PtyManager;

struct AppState {
    db: Database,
    pty: PtyManager,
}

#[tauri::command]
fn get_app_info(state: State<AppState>) -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        data_dir: state.db.data_dir.to_string_lossy().to_string(),
        db_path: state.db.db_path.to_string_lossy().to_string(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        available_shells: pty::detect_available_shells(),
    }
}

#[tauri::command]
fn list_groups(state: State<AppState>) -> Result<Vec<HostGroup>, String> {
    state.db.list_groups()
}

#[tauri::command]
fn create_group(state: State<AppState>, name: String, color: String) -> Result<HostGroup, String> {
    state.db.create_group(name, color)
}

#[tauri::command]
fn list_hosts(state: State<AppState>) -> Result<Vec<HostEntry>, String> {
    state.db.list_hosts()
}

#[tauri::command]
fn create_host(state: State<AppState>, input: CreateHostInput) -> Result<HostEntry, String> {
    state.db.create_host(input)
}

#[tauri::command]
fn update_host(
    state: State<AppState>,
    id: String,
    input: CreateHostInput,
) -> Result<HostEntry, String> {
    state.db.update_host(id, input)
}

#[tauri::command]
fn delete_host(state: State<AppState>, id: String) -> Result<(), String> {
    state.db.delete_host(id)
}

#[tauri::command]
fn list_tunnels(state: State<AppState>) -> Result<Vec<TunnelProfile>, String> {
    state.db.list_tunnels()
}

#[tauri::command]
fn create_tunnel(
    state: State<AppState>,
    input: CreateTunnelInput,
) -> Result<TunnelProfile, String> {
    state.db.create_tunnel(input)
}

#[tauri::command]
fn delete_tunnel(state: State<AppState>, id: String) -> Result<(), String> {
    state.db.delete_tunnel(id)
}

#[tauri::command]
fn get_settings(state: State<AppState>) -> Result<HashMap<String, String>, String> {
    state.db.get_settings()
}

#[tauri::command]
fn set_setting(state: State<AppState>, key: String, value: String) -> Result<(), String> {
    state.db.set_setting(key, value)
}

#[tauri::command]
fn get_cloudflare_status() -> CloudflareStatus {
    cloudflare::get_status()
}

#[tauri::command]
fn toggle_warp(connect: bool) -> Result<CloudflareStatus, String> {
    cloudflare::toggle_warp(connect)
}

#[tauri::command]
fn spawn_local_pty(
    app: AppHandle,
    state: State<AppState>,
    shell_command: String,
    cols: u16,
    rows: u16,
) -> Result<String, String> {
    state.pty.spawn(app, shell_command, cols, rows)
}

#[tauri::command]
fn write_pty(state: State<AppState>, session_id: String, data: String) -> Result<(), String> {
    state.pty.write(&session_id, &data)
}

#[tauri::command]
fn resize_pty(
    state: State<AppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state.pty.resize(&session_id, cols, rows)
}

#[tauri::command]
fn close_pty(state: State<AppState>, session_id: String) -> Result<(), String> {
    state.pty.close(&session_id)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let db = Database::init().map_err(|e| -> Box<dyn std::error::Error> { e.into() })?;
            app.manage(AppState {
                db,
                pty: PtyManager::default(),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            list_groups,
            create_group,
            list_hosts,
            create_host,
            update_host,
            delete_host,
            list_tunnels,
            create_tunnel,
            delete_tunnel,
            get_settings,
            set_setting,
            get_cloudflare_status,
            toggle_warp,
            spawn_local_pty,
            write_pty,
            resize_pty,
            close_pty,
        ])
        .run(tauri::generate_context!())
        .expect("error while running KnitBox");
}
