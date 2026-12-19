mod cloudflare;
mod db;
mod ftp;
mod input_grab;
mod models;
mod pty;
mod rdp;
mod serial;
mod sftp;
mod ssh;
mod telnet;
mod vault;
mod vnc;

use std::collections::HashMap;
use tauri::{
    ipc::{Channel, InvokeResponseBody},
    AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder,
};

use cloudflare::TunnelManager;
use db::{Database, CURRENT_SCHEMA_VERSION};
use ftp::{FtpConnectResult, FtpManager};
use models::{
    AppInfo, CloudflareStatus, ConnectionLog, CreateHostInput, CreateKeychainInput,
    CreatePortForwardInput, CreateSnippetInput, FsEntry, HostEntry, HostGroup, KeychainItem,
    KnownHost, LocalDirListing, PortForward, SftpConnectResult, Snippet, TunnelSessionInfo,
};
use pty::PtyManager;
use serial::{SerialManager, SerialPortInfoItem};
use sftp::SftpManager;
use ssh::{SshConnectResult, SshManager};
use telnet::TelnetManager;
use vnc::VncManager;

struct AppState {
    db: Database,
    pty: PtyManager,
    ssh: SshManager,
    sftp: SftpManager,
    vnc: VncManager,
    ftp: FtpManager,
    telnet: TelnetManager,
    serial: SerialManager,
    tunnels: TunnelManager,
}

#[tauri::command]
fn get_app_info(state: State<AppState>) -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        data_dir: state.db.data_dir.to_string_lossy().to_string(),
        db_path: state.db.db_path.to_string_lossy().to_string(),
        schema_version: CURRENT_SCHEMA_VERSION,
        is_msix: vault::is_packaged_msix(),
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
fn save_host_password(
    state: State<AppState>,
    id: String,
    password: String,
) -> Result<(), String> {
    state.db.set_host_password(&id, &password)
}

#[tauri::command]
fn delete_host(state: State<AppState>, id: String) -> Result<(), String> {
    state.db.delete_host(id)
}

#[tauri::command]
fn start_cloudflared_tunnel(
    state: State<AppState>,
    session_key: String,
    hostname: String,
    protocol: String,
    custom_port: Option<u16>,
) -> Result<TunnelSessionInfo, String> {
    state
        .tunnels
        .start(session_key, hostname, protocol, custom_port)
}

#[tauri::command]
fn stop_cloudflared_tunnel(state: State<AppState>, session_key: String) {
    state.tunnels.stop(&session_key);
}

#[tauri::command]
fn prepare_for_update(state: State<AppState>) -> Result<(), String> {
    state.tunnels.stop_all();
    state.db.checkpoint_wal()?;
    Ok(())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn connect_ssh(
    app: AppHandle,
    state: State<'_, AppState>,
    host_id: Option<String>,
    tunnel_session_key: Option<String>,
    host: String,
    port: u16,
    display_hostname: String,
    display_port: Option<u16>,
    username: String,
    password: Option<String>,
    private_key_path: Option<String>,
    passphrase: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<SshConnectResult, String> {
    let resolved_pw = match password.as_deref() {
        Some(p) if !p.is_empty() => Some(p.to_string()),
        _ => match host_id.as_deref() {
            Some(id) => state.db.get_host_password(id)?,
            None => None,
        },
    };

    let result = state
        .ssh
        .connect(
            app,
            host,
            port,
            username,
            resolved_pw,
            private_key_path,
            passphrase,
            cols,
            rows,
        )
        .await
        .map_err(|err| {
            if let Some(ref key) = tunnel_session_key {
                let logs = state.tunnels.get_logs(key);
                if !logs.is_empty() {
                    let tail = logs.iter().rev().take(4).cloned().collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n");
                    return format!("{err}\n\ncloudflared log:\n{tail}");
                }
            }
            err
        })?;

    let _ = state.db.record_known_host(
        display_hostname,
        display_port.unwrap_or(port),
        result.key_type.clone(),
        result.fingerprint.clone(),
    );

    Ok(result)
}

#[tauri::command]
fn write_ssh(state: State<AppState>, session_id: String, data: String) -> Result<(), String> {
    state.ssh.write(&session_id, &data)
}

#[tauri::command]
fn resize_ssh(
    state: State<AppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state.ssh.resize(&session_id, cols, rows)
}

#[tauri::command]
fn close_ssh(state: State<AppState>, session_id: String) -> Result<(), String> {
    state.ssh.close(&session_id)
}

#[tauri::command]
fn local_list_dir(path: Option<String>) -> Result<LocalDirListing, String> {
    sftp::local_list_dir(path)
}

#[tauri::command]
fn local_mkdir(path: String) -> Result<(), String> {
    sftp::local_mkdir(&path)
}

#[tauri::command]
fn local_delete(path: String, is_dir: bool) -> Result<(), String> {
    sftp::local_delete(&path, is_dir)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn sftp_connect(
    state: State<'_, AppState>,
    host_id: Option<String>,
    host: String,
    port: u16,
    username: String,
    password: Option<String>,
    private_key_path: Option<String>,
    passphrase: Option<String>,
) -> Result<SftpConnectResult, String> {
    let resolved_pw = match password.as_deref() {
        Some(p) if !p.is_empty() => Some(p.to_string()),
        _ => match host_id.as_deref() {
            Some(id) => state.db.get_host_password(id)?,
            None => None,
        },
    };

    state
        .sftp
        .connect(
            &state.ssh.runtime,
            host,
            port,
            username,
            resolved_pw,
            private_key_path,
            passphrase,
        )
        .await
}

#[tauri::command]
async fn sftp_list_dir(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
) -> Result<LocalDirListing, String> {
    state
        .sftp
        .list_dir(&state.ssh.runtime, &session_id, path)
        .await
}

#[tauri::command]
async fn sftp_mkdir(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
) -> Result<(), String> {
    state
        .sftp
        .mkdir(&state.ssh.runtime, &session_id, path)
        .await
}

#[tauri::command]
async fn sftp_delete(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
    is_dir: bool,
) -> Result<(), String> {
    state
        .sftp
        .delete(&state.ssh.runtime, &session_id, path, is_dir)
        .await
}

#[tauri::command]
async fn sftp_upload(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    local_path: String,
    remote_path: String,
    transfer_id: String,
) -> Result<(), String> {
    state
        .sftp
        .upload(
            app,
            &state.ssh.runtime,
            &session_id,
            local_path,
            remote_path,
            transfer_id,
        )
        .await
}

#[tauri::command]
async fn sftp_download(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    remote_path: String,
    local_path: String,
    transfer_id: String,
) -> Result<(), String> {
    state
        .sftp
        .download(
            app,
            &state.ssh.runtime,
            &session_id,
            remote_path,
            local_path,
            transfer_id,
        )
        .await
}

#[tauri::command]
async fn sftp_transfer_between(
    app: AppHandle,
    state: State<'_, AppState>,
    src_session_id: String,
    src_path: String,
    dst_session_id: String,
    dst_path: String,
    transfer_id: String,
) -> Result<(), String> {
    state
        .sftp
        .transfer_between(
            app,
            &state.ssh.runtime,
            &src_session_id,
            src_path,
            &dst_session_id,
            dst_path,
            transfer_id,
        )
        .await
}

#[tauri::command]
fn sftp_close(state: State<AppState>, session_id: String) {
    state.sftp.close(&state.ssh.runtime, &session_id);
}

#[tauri::command]
fn list_local_ssh_keys() -> Vec<String> {
    let mut keys = Vec::new();
    if let Some(home) = dirs::home_dir() {
        let ssh_dir = home.join(".ssh");
        if let Ok(entries) = std::fs::read_dir(ssh_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_file() {
                    let name = entry.file_name().to_string_lossy().to_string();
                    if !name.ends_with(".pub")
                        && name != "known_hosts"
                        && name != "known_hosts.old"
                        && name != "config"
                        && name != "authorized_keys"
                    {
                        keys.push(path.to_string_lossy().to_string());
                    }
                }
            }
        }
    }
    keys.sort();
    keys
}

#[tauri::command]
fn list_keychain(state: State<AppState>) -> Result<Vec<KeychainItem>, String> {
    state.db.list_keychain()
}

#[tauri::command]
fn create_keychain_item(
    state: State<AppState>,
    input: CreateKeychainInput,
) -> Result<KeychainItem, String> {
    state.db.create_keychain_item(input)
}

#[tauri::command]
fn delete_keychain_item(state: State<AppState>, id: String) -> Result<(), String> {
    state.db.delete_keychain_item(id)
}

#[tauri::command]
fn list_port_forwards(state: State<AppState>) -> Result<Vec<PortForward>, String> {
    state.db.list_port_forwards()
}

#[tauri::command]
fn create_port_forward(
    state: State<AppState>,
    input: CreatePortForwardInput,
) -> Result<PortForward, String> {
    state.db.create_port_forward(input)
}

#[tauri::command]
fn delete_port_forward(state: State<AppState>, id: String) -> Result<(), String> {
    state.db.delete_port_forward(id)
}

#[tauri::command]
fn list_snippets(state: State<AppState>) -> Result<Vec<Snippet>, String> {
    state.db.list_snippets()
}

#[tauri::command]
fn create_snippet(state: State<AppState>, input: CreateSnippetInput) -> Result<Snippet, String> {
    state.db.create_snippet(input)
}

#[tauri::command]
fn delete_snippet(state: State<AppState>, id: String) -> Result<(), String> {
    state.db.delete_snippet(id)
}

#[tauri::command]
fn list_known_hosts(state: State<AppState>) -> Result<Vec<KnownHost>, String> {
    state.db.list_known_hosts()
}

#[tauri::command]
fn delete_known_host(state: State<AppState>, id: String) -> Result<(), String> {
    state.db.delete_known_host(id)
}

#[tauri::command]
fn list_logs(state: State<AppState>) -> Result<Vec<ConnectionLog>, String> {
    state.db.list_logs()
}

#[tauri::command]
fn append_log(
    state: State<AppState>,
    host_name: String,
    protocol: String,
    target: String,
    status: String,
    message: String,
) -> Result<ConnectionLog, String> {
    state.db.append_log(host_name, protocol, target, status, message)
}

#[tauri::command]
fn clear_logs(state: State<AppState>) -> Result<(), String> {
    state.db.clear_logs()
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
async fn spawn_local_pty(
    app: AppHandle,
    state: State<'_, AppState>,
    shell_command: String,
    cols: u16,
    rows: u16,
) -> Result<String, String> {
    let pty = state.pty.clone();
    tokio::task::spawn_blocking(move || pty.spawn(app, shell_command, cols, rows))
        .await
        .map_err(|e| format!("Failed to join PTY spawn task: {e}"))?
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

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn connect_vnc(
    state: State<'_, AppState>,
    host_id: Option<String>,
    tunnel_session_key: Option<String>,
    host: String,
    port: u16,
    username: Option<String>,
    password: Option<String>,
    on_frame: Channel<InvokeResponseBody>,
) -> Result<String, String> {
    let resolved_pw = match password.as_deref() {
        Some(p) if !p.is_empty() => Some(p.to_string()),
        _ => match host_id.as_deref() {
            Some(id) => state.db.get_host_password(id)?,
            None => None,
        },
    };

    state
        .vnc
        .connect(on_frame, &state.ssh.runtime, host, port, username, resolved_pw)
        .await
        .map_err(|err| {
            if let Some(ref key) = tunnel_session_key {
                let logs = state.tunnels.get_logs(key);
                if !logs.is_empty() {
                    let tail = logs
                        .iter()
                        .rev()
                        .take(4)
                        .cloned()
                        .collect::<Vec<_>>()
                        .into_iter()
                        .rev()
                        .collect::<Vec<_>>()
                        .join("\n");
                    return format!("{err}\n\ncloudflared log:\n{tail}");
                }
            }
            err
        })
}

#[tauri::command]
fn vnc_key(state: State<AppState>, session_id: String, keycode: u32, down: bool) -> Result<(), String> {
    state.vnc.send_key(&session_id, keycode, down)
}

#[tauri::command]
fn vnc_pointer(
    state: State<AppState>,
    session_id: String,
    x: u16,
    y: u16,
    buttons: u8,
) -> Result<(), String> {
    state.vnc.send_pointer(&session_id, x, y, buttons)
}

#[tauri::command]
fn vnc_refresh(state: State<AppState>, session_id: String) -> Result<(), String> {
    state.vnc.refresh(&session_id)
}

#[tauri::command]
fn vnc_clipboard(state: State<AppState>, session_id: String, text: String) -> Result<(), String> {
    state.vnc.send_clipboard(&session_id, text)
}

#[tauri::command]
fn close_vnc(state: State<AppState>, session_id: String) {
    input_grab::release_vnc_input_lock();
    state.vnc.close(&session_id);
}

#[tauri::command]
fn set_vnc_input_lock(app: AppHandle, locked: bool) {
    input_grab::set_vnc_input_lock(&app, locked);
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn launch_rdp_session(
    state: State<AppState>,
    host_id: Option<String>,
    host: String,
    port: u16,
    username: Option<String>,
    password: Option<String>,
    width: Option<u16>,
    height: Option<u16>,
    fullscreen: bool,
    admin: bool,
    multimon: bool,
) -> Result<String, String> {
    let resolved_pw = match password.as_deref() {
        Some(p) if !p.is_empty() => Some(p.to_string()),
        _ => match host_id.as_deref() {
            Some(id) => state.db.get_host_password(id)?,
            None => None,
        },
    };
    rdp::launch_rdp(
        &host,
        port,
        username.as_deref(),
        resolved_pw.as_deref(),
        width,
        height,
        fullscreen,
        admin,
        multimon,
    )
}

#[tauri::command]
async fn telnet_connect(
    state: State<'_, AppState>,
    host: String,
    port: u16,
    on_data: Channel<InvokeResponseBody>,
) -> Result<String, String> {
    state
        .telnet
        .connect(&state.ssh.runtime, host, port, on_data)
        .await
}

#[tauri::command]
fn telnet_write(state: State<AppState>, session_id: String, data: String) -> Result<(), String> {
    state.telnet.write(&session_id, &data)
}

#[tauri::command]
fn telnet_close(state: State<AppState>, session_id: String) {
    state.telnet.close(&session_id);
}

#[tauri::command]
fn list_serial_ports() -> Result<Vec<SerialPortInfoItem>, String> {
    serial::list_ports()
}

#[tauri::command]
fn serial_connect(
    state: State<AppState>,
    port_name: String,
    baud_rate: u32,
    on_data: Channel<InvokeResponseBody>,
) -> Result<String, String> {
    state.serial.connect(port_name, baud_rate, on_data)
}

#[tauri::command]
fn serial_write(state: State<AppState>, session_id: String, data: String) -> Result<(), String> {
    state.serial.write(&session_id, &data)
}

#[tauri::command]
fn serial_close(state: State<AppState>, session_id: String) {
    state.serial.close(&session_id);
}

#[tauri::command]
async fn ftp_connect(
    state: State<'_, AppState>,
    host_id: Option<String>,
    host: String,
    port: u16,
    username: Option<String>,
    password: Option<String>,
) -> Result<FtpConnectResult, String> {
    let resolved_pw = match password.as_deref() {
        Some(p) if !p.is_empty() => Some(p.to_string()),
        _ => match host_id.as_deref() {
            Some(id) => state.db.get_host_password(id)?,
            None => None,
        },
    };
    state
        .ftp
        .connect(&state.ssh.runtime, host, port, username, resolved_pw)
        .await
}

#[tauri::command]
async fn ftp_list_dir(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
) -> Result<(String, Vec<FsEntry>), String> {
    state
        .ftp
        .list_dir(&state.ssh.runtime, session_id, path)
        .await
}

#[tauri::command]
async fn ftp_mkdir(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
) -> Result<(), String> {
    state.ftp.mkdir(&state.ssh.runtime, session_id, path).await
}

#[tauri::command]
async fn ftp_delete(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
    is_dir: bool,
) -> Result<(), String> {
    state
        .ftp
        .delete(&state.ssh.runtime, session_id, path, is_dir)
        .await
}

#[tauri::command]
async fn ftp_download(
    state: State<'_, AppState>,
    session_id: String,
    remote_path: String,
    local_path: String,
) -> Result<u64, String> {
    state
        .ftp
        .download(&state.ssh.runtime, session_id, remote_path, local_path)
        .await
}

#[tauri::command]
async fn ftp_upload(
    state: State<'_, AppState>,
    session_id: String,
    local_path: String,
    remote_path: String,
) -> Result<u64, String> {
    state
        .ftp
        .upload(&state.ssh.runtime, session_id, local_path, remote_path)
        .await
}

#[tauri::command]
fn ftp_close(state: State<AppState>, session_id: String) {
    state.ftp.close(&session_id);
}

#[tauri::command]
async fn open_browser_window(
    app: AppHandle,
    url: String,
    title: Option<String>,
) -> Result<(), String> {
    let normalized = if url.starts_with("http://") || url.starts_with("https://") {
        url
    } else {
        format!("https://{url}")
    };
    let parsed: tauri::Url = normalized
        .parse()
        .map_err(|e| format!("Invalid URL '{normalized}': {e}"))?;
    let label = format!("browser-{}", uuid::Uuid::new_v4().simple());
    WebviewWindowBuilder::new(&app, label, WebviewUrl::External(parsed))
        .title(title.unwrap_or_else(|| "KnitBox Browser".to_string()))
        .inner_size(1240.0, 820.0)
        .center()
        .build()
        .map_err(|e| format!("Failed to launch integrated browser: {e}"))?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_process::init());

    // Only enable the GitHub auto-updater on non-MSIX builds; Microsoft Store manages MSIX updates.
    if !vault::is_packaged_msix() {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    builder
        .setup(|app| {
            let db = Database::init().map_err(|e| -> Box<dyn std::error::Error> { e.into() })?;
            app.manage(AppState {
                db,
                pty: PtyManager::default(),
                ssh: SshManager::default(),
                sftp: SftpManager::default(),
                vnc: VncManager::default(),
                ftp: FtpManager::default(),
                telnet: TelnetManager::default(),
                serial: SerialManager::default(),
                tunnels: TunnelManager::default(),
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
            save_host_password,
            delete_host,
            start_cloudflared_tunnel,
            stop_cloudflared_tunnel,
            prepare_for_update,
            connect_ssh,
            write_ssh,
            resize_ssh,
            close_ssh,
            local_list_dir,
            local_mkdir,
            local_delete,
            sftp_connect,
            sftp_list_dir,
            sftp_mkdir,
            sftp_delete,
            sftp_upload,
            sftp_download,
            sftp_transfer_between,
            sftp_close,
            list_local_ssh_keys,
            list_keychain,
            create_keychain_item,
            delete_keychain_item,
            list_port_forwards,
            create_port_forward,
            delete_port_forward,
            list_snippets,
            create_snippet,
            delete_snippet,
            list_known_hosts,
            delete_known_host,
            list_logs,
            append_log,
            clear_logs,
            get_settings,
            set_setting,
            get_cloudflare_status,
            toggle_warp,
            spawn_local_pty,
            write_pty,
            resize_pty,
            close_pty,
            connect_vnc,
            vnc_key,
            vnc_pointer,
            vnc_refresh,
            vnc_clipboard,
            close_vnc,
            set_vnc_input_lock,
            launch_rdp_session,
            telnet_connect,
            telnet_write,
            telnet_close,
            list_serial_ports,
            serial_connect,
            serial_write,
            serial_close,
            ftp_connect,
            ftp_list_dir,
            ftp_mkdir,
            ftp_delete,
            ftp_download,
            ftp_upload,
            ftp_close,
            open_browser_window,
        ])
        .build(tauri::generate_context!())
        .expect("error while building KnitBox - Remote Client")
        .run(|app_handle, event| {
            match event {
                tauri::RunEvent::WindowEvent {
                    event: tauri::WindowEvent::Focused(false),
                    ..
                } => {
                    input_grab::release_vnc_input_lock();
                }
                tauri::RunEvent::Exit => {
                    input_grab::release_vnc_input_lock();
                    if let Some(state) = app_handle.try_state::<AppState>() {
                        state.tunnels.stop_all();
                    }
                }
                _ => {}
            }
        });
}
