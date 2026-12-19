use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;

use russh::client;
use russh::Disconnect;
use russh_sftp::client::SftpSession;
use russh_sftp::protocol::OpenFlags;
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use uuid::Uuid;

use crate::models::{FsEntry, LocalDirListing, SftpConnectResult};
use crate::ssh::{establish_authenticated_session, SshClientHandler};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpTransferProgress {
    pub transfer_id: String,
    pub file_name: String,
    pub bytes_done: u64,
    pub total_bytes: u64,
    pub done: bool,
    pub error: Option<String>,
}

struct SftpConnection {
    sftp: Arc<SftpSession>,
    ssh: client::Handle<SshClientHandler>,
}

#[derive(Default)]
pub struct SftpManager {
    sessions: Arc<Mutex<HashMap<String, SftpConnection>>>,
}

fn join_remote(dir: &str, name: &str) -> String {
    if dir == "/" {
        format!("/{name}")
    } else {
        format!("{}/{}", dir.trim_end_matches('/'), name)
    }
}

pub fn local_list_dir(path: Option<String>) -> Result<LocalDirListing, String> {
    let target = match path.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(p) => PathBuf::from(p),
        None => dirs::home_dir().unwrap_or_else(|| PathBuf::from("C:\\")),
    };

    let canonical = std::fs::canonicalize(&target).unwrap_or_else(|_| target.clone());
    // Strip Windows verbatim prefix `\\?\` for clean display paths
    let cwd_raw = canonical.to_string_lossy().to_string();
    let cwd = cwd_raw.strip_prefix(r"\\?\").unwrap_or(&cwd_raw).to_string();

    let read_dir = std::fs::read_dir(&canonical)
        .map_err(|e| format!("Failed to read local directory {cwd}: {e}"))?;

    let mut entries = Vec::new();
    for item in read_dir.flatten() {
        let name = item.file_name().to_string_lossy().to_string();
        let meta = match item.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let is_dir = meta.is_dir();
        let size = if is_dir { 0 } else { meta.len() };
        let modified = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64);
        let full_raw = item.path().to_string_lossy().to_string();
        let full = full_raw.strip_prefix(r"\\?\").unwrap_or(&full_raw).to_string();
        let perms = if meta.permissions().readonly() {
            "r--".to_string()
        } else {
            "rw-".to_string()
        };
        entries.push(FsEntry {
            name,
            path: full,
            is_dir,
            size,
            modified,
            permissions: perms,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(LocalDirListing { cwd, entries })
}

pub fn local_mkdir(path: &str) -> Result<(), String> {
    std::fs::create_dir_all(path).map_err(|e| format!("Failed to create directory: {e}"))
}

pub fn local_delete(path: &str, is_dir: bool) -> Result<(), String> {
    if is_dir {
        std::fs::remove_dir_all(path).map_err(|e| format!("Failed to remove directory: {e}"))
    } else {
        std::fs::remove_file(path).map_err(|e| format!("Failed to delete file: {e}"))
    }
}

impl SftpManager {
    fn get_sftp(&self, session_id: &str) -> Result<Arc<SftpSession>, String> {
        let map = self.sessions.lock().map_err(|e| e.to_string())?;
        map.get(session_id)
            .map(|c| Arc::clone(&c.sftp))
            .ok_or_else(|| "SFTP session not found".to_string())
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn connect(
        &self,
        runtime: &tokio::runtime::Runtime,
        host: String,
        port: u16,
        username: String,
        password: Option<String>,
        private_key_path: Option<String>,
        passphrase: Option<String>,
    ) -> Result<SftpConnectResult, String> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let sessions = Arc::clone(&self.sessions);

        runtime.spawn(async move {
            let res = async {
                let (ssh, _key_type, _fp) = establish_authenticated_session(
                    &host,
                    port,
                    &username,
                    password.as_deref(),
                    private_key_path.as_deref(),
                    passphrase.as_deref(),
                )
                .await?;

                let channel = ssh
                    .channel_open_session()
                    .await
                    .map_err(|e| format!("Failed to open SFTP channel: {e}"))?;
                channel
                    .request_subsystem(true, "sftp")
                    .await
                    .map_err(|e| format!("Failed to start SFTP subsystem: {e}"))?;

                let sftp = SftpSession::new(channel.into_stream())
                    .await
                    .map_err(|e| format!("SFTP handshake failed: {e}"))?;
                let cwd = sftp
                    .canonicalize(".")
                    .await
                    .unwrap_or_else(|_| "/".to_string());

                let session_id = Uuid::new_v4().to_string();
                if let Ok(mut map) = sessions.lock() {
                    map.insert(
                        session_id.clone(),
                        SftpConnection {
                            sftp: Arc::new(sftp),
                            ssh,
                        },
                    );
                }

                Ok(SftpConnectResult { session_id, cwd })
            }
            .await;
            let _ = tx.send(res);
        });

        rx.await.map_err(|_| "SFTP connection cancelled".to_string())?
    }

    pub async fn list_dir(
        &self,
        runtime: &tokio::runtime::Runtime,
        session_id: &str,
        path: String,
    ) -> Result<LocalDirListing, String> {
        let sftp = self.get_sftp(session_id)?;
        let (tx, rx) = tokio::sync::oneshot::channel();

        runtime.spawn(async move {
            let res = async {
                let resolved = sftp.canonicalize(&path).await.unwrap_or_else(|_| path.clone());
                let dir_entries = sftp
                    .read_dir(&resolved)
                    .await
                    .map_err(|e| format!("Failed to list {resolved}: {e}"))?;

                let mut entries = Vec::new();
                for item in dir_entries {
                    let name = item.file_name();
                    if name == "." || name == ".." {
                        continue;
                    }
                    let meta = item.metadata();
                    let is_dir = meta.is_dir();
                    let size = if is_dir { 0 } else { meta.len() };
                    let modified = meta.mtime.map(|m| m as i64);
                    let permissions = meta.permissions().to_string();
                    let full_path = join_remote(&resolved, &name);
                    entries.push(FsEntry {
                        name,
                        path: full_path,
                        is_dir,
                        size,
                        modified,
                        permissions,
                    });
                }

                entries.sort_by(|a, b| {
                    b.is_dir
                        .cmp(&a.is_dir)
                        .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
                });

                Ok(LocalDirListing {
                    cwd: resolved,
                    entries,
                })
            }
            .await;
            let _ = tx.send(res);
        });

        rx.await.map_err(|_| "SFTP list cancelled".to_string())?
    }

    pub async fn mkdir(
        &self,
        runtime: &tokio::runtime::Runtime,
        session_id: &str,
        path: String,
    ) -> Result<(), String> {
        let sftp = self.get_sftp(session_id)?;
        let (tx, rx) = tokio::sync::oneshot::channel();
        runtime.spawn(async move {
            let res = sftp
                .create_dir(&path)
                .await
                .map_err(|e| format!("Failed to create remote directory: {e}"));
            let _ = tx.send(res);
        });
        rx.await.map_err(|_| "SFTP mkdir cancelled".to_string())?
    }

    pub async fn delete(
        &self,
        runtime: &tokio::runtime::Runtime,
        session_id: &str,
        path: String,
        is_dir: bool,
    ) -> Result<(), String> {
        let sftp = self.get_sftp(session_id)?;
        let (tx, rx) = tokio::sync::oneshot::channel();
        runtime.spawn(async move {
            let res = if is_dir {
                sftp.remove_dir(&path)
                    .await
                    .map_err(|e| format!("Failed to remove remote directory: {e}"))
            } else {
                sftp.remove_file(&path)
                    .await
                    .map_err(|e| format!("Failed to remove remote file: {e}"))
            };
            let _ = tx.send(res);
        });
        rx.await.map_err(|_| "SFTP delete cancelled".to_string())?
    }

    pub async fn upload(
        &self,
        app: AppHandle,
        runtime: &tokio::runtime::Runtime,
        session_id: &str,
        local_path: String,
        remote_path: String,
        transfer_id: String,
    ) -> Result<(), String> {
        let sftp = self.get_sftp(session_id)?;
        let (tx, rx) = tokio::sync::oneshot::channel();

        runtime.spawn(async move {
            let file_name = Path::new(&local_path)
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| local_path.clone());

            let res: Result<(), String> = async {
                let mut src = tokio::fs::File::open(&local_path)
                    .await
                    .map_err(|e| format!("Failed to open local file: {e}"))?;
                let total_bytes = src.metadata().await.map(|m| m.len()).unwrap_or(0);
                let mut dst = sftp
                    .open_with_flags(
                        &remote_path,
                        OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE,
                    )
                    .await
                    .map_err(|e| format!("Failed to open remote file for write: {e}"))?;

                let mut buf = vec![0u8; 64 * 1024];
                let mut done_bytes: u64 = 0;
                loop {
                    let n = src
                        .read(&mut buf)
                        .await
                        .map_err(|e| format!("Read error: {e}"))?;
                    if n == 0 {
                        break;
                    }
                    dst.write_all(&buf[..n])
                        .await
                        .map_err(|e| format!("Remote write error: {e}"))?;
                    done_bytes += n as u64;
                    let _ = app.emit(
                        "sftp-transfer-progress",
                        SftpTransferProgress {
                            transfer_id: transfer_id.clone(),
                            file_name: file_name.clone(),
                            bytes_done: done_bytes,
                            total_bytes,
                            done: false,
                            error: None,
                        },
                    );
                }
                let _ = dst.flush().await;
                let _ = dst.shutdown().await;
                let _ = app.emit(
                    "sftp-transfer-progress",
                    SftpTransferProgress {
                        transfer_id,
                        file_name,
                        bytes_done: done_bytes,
                        total_bytes: total_bytes.max(done_bytes),
                        done: true,
                        error: None,
                    },
                );
                Ok(())
            }
            .await;

            let _ = tx.send(res);
        });

        rx.await.map_err(|_| "SFTP upload cancelled".to_string())?
    }

    pub async fn download(
        &self,
        app: AppHandle,
        runtime: &tokio::runtime::Runtime,
        session_id: &str,
        remote_path: String,
        local_path: String,
        transfer_id: String,
    ) -> Result<(), String> {
        let sftp = self.get_sftp(session_id)?;
        let (tx, rx) = tokio::sync::oneshot::channel();

        runtime.spawn(async move {
            let file_name = remote_path
                .rsplit('/')
                .next()
                .unwrap_or(&remote_path)
                .to_string();

            let res: Result<(), String> = async {
                let mut src = sftp
                    .open(&remote_path)
                    .await
                    .map_err(|e| format!("Failed to open remote file: {e}"))?;
                let total_bytes = src.metadata().await.map(|m| m.len()).unwrap_or(0);
                let mut dst = tokio::fs::File::create(&local_path)
                    .await
                    .map_err(|e| format!("Failed to create local file: {e}"))?;

                let mut buf = vec![0u8; 64 * 1024];
                let mut done_bytes: u64 = 0;
                loop {
                    let n = src
                        .read(&mut buf)
                        .await
                        .map_err(|e| format!("Remote read error: {e}"))?;
                    if n == 0 {
                        break;
                    }
                    dst.write_all(&buf[..n])
                        .await
                        .map_err(|e| format!("Local write error: {e}"))?;
                    done_bytes += n as u64;
                    let _ = app.emit(
                        "sftp-transfer-progress",
                        SftpTransferProgress {
                            transfer_id: transfer_id.clone(),
                            file_name: file_name.clone(),
                            bytes_done: done_bytes,
                            total_bytes,
                            done: false,
                            error: None,
                        },
                    );
                }
                let _ = dst.flush().await;
                let _ = app.emit(
                    "sftp-transfer-progress",
                    SftpTransferProgress {
                        transfer_id,
                        file_name,
                        bytes_done: done_bytes,
                        total_bytes: total_bytes.max(done_bytes),
                        done: true,
                        error: None,
                    },
                );
                Ok(())
            }
            .await;

            let _ = tx.send(res);
        });

        rx.await.map_err(|_| "SFTP download cancelled".to_string())?
    }

    /// Direct server-to-server SFTP transfer streamed through memory.
    #[allow(clippy::too_many_arguments)]
    pub async fn transfer_between(
        &self,
        app: AppHandle,
        runtime: &tokio::runtime::Runtime,
        src_session_id: &str,
        src_path: String,
        dst_session_id: &str,
        dst_path: String,
        transfer_id: String,
    ) -> Result<(), String> {
        let src_sftp = self.get_sftp(src_session_id)?;
        let dst_sftp = self.get_sftp(dst_session_id)?;
        let (tx, rx) = tokio::sync::oneshot::channel();

        runtime.spawn(async move {
            let file_name = src_path.rsplit('/').next().unwrap_or(&src_path).to_string();

            let res: Result<(), String> = async {
                let mut src = src_sftp
                    .open(&src_path)
                    .await
                    .map_err(|e| format!("Source open error: {e}"))?;
                let total_bytes = src.metadata().await.map(|m| m.len()).unwrap_or(0);
                let mut dst = dst_sftp
                    .open_with_flags(
                        &dst_path,
                        OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE,
                    )
                    .await
                    .map_err(|e| format!("Target open error: {e}"))?;

                let mut buf = vec![0u8; 64 * 1024];
                let mut done_bytes: u64 = 0;
                loop {
                    let n = src
                        .read(&mut buf)
                        .await
                        .map_err(|e| format!("Source read error: {e}"))?;
                    if n == 0 {
                        break;
                    }
                    dst.write_all(&buf[..n])
                        .await
                        .map_err(|e| format!("Target write error: {e}"))?;
                    done_bytes += n as u64;
                    let _ = app.emit(
                        "sftp-transfer-progress",
                        SftpTransferProgress {
                            transfer_id: transfer_id.clone(),
                            file_name: file_name.clone(),
                            bytes_done: done_bytes,
                            total_bytes,
                            done: false,
                            error: None,
                        },
                    );
                }
                let _ = dst.flush().await;
                let _ = dst.shutdown().await;
                let _ = app.emit(
                    "sftp-transfer-progress",
                    SftpTransferProgress {
                        transfer_id,
                        file_name,
                        bytes_done: done_bytes,
                        total_bytes: total_bytes.max(done_bytes),
                        done: true,
                        error: None,
                    },
                );
                Ok(())
            }
            .await;

            let _ = tx.send(res);
        });

        rx.await.map_err(|_| "Cross-server transfer cancelled".to_string())?
    }

    pub fn close(&self, runtime: &tokio::runtime::Runtime, session_id: &str) {
        let removed = self
            .sessions
            .lock()
            .ok()
            .and_then(|mut map| map.remove(session_id));
        if let Some(conn) = removed {
            runtime.spawn(async move {
                let _ = conn.sftp.close().await;
                let _ = conn.ssh.disconnect(Disconnect::ByApplication, "", "en").await;
            });
        }
    }
}
