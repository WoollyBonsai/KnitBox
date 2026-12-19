use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use std::thread;

use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

use crate::models::ShellOption;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PtyOutputPayload {
    session_id: String,
    data: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PtyExitPayload {
    session_id: String,
}

struct PtySession {
    writer: Box<dyn Write + Send>,
    master: Box<dyn MasterPty + Send>,
}

#[derive(Clone, Default)]
pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<String, PtySession>>>,
}

pub fn detect_available_shells() -> Vec<ShellOption> {
    let mut shells = Vec::new();
    #[cfg(windows)]
    {
        if which("pwsh.exe") {
            shells.push(ShellOption {
                id: "pwsh".to_string(),
                label: "PowerShell 7".to_string(),
                command: "pwsh.exe".to_string(),
            });
        }
        shells.push(ShellOption {
            id: "powershell".to_string(),
            label: "PowerShell".to_string(),
            command: "powershell.exe".to_string(),
        });
        shells.push(ShellOption {
            id: "cmd".to_string(),
            label: "Command Prompt".to_string(),
            command: "cmd.exe".to_string(),
        });
        if which("wsl.exe") {
            shells.push(ShellOption {
                id: "wsl".to_string(),
                label: "WSL".to_string(),
                command: "wsl.exe".to_string(),
            });
        }
    }
    #[cfg(not(windows))]
    {
        let default_shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".to_string());
        shells.push(ShellOption {
            id: "default".to_string(),
            label: "Default Shell".to_string(),
            command: default_shell,
        });
    }
    shells
}

fn which(binary: &str) -> bool {
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            if dir.join(binary).exists() {
                return true;
            }
        }
    }
    false
}

impl PtyManager {
    pub fn spawn(
        &self,
        app: AppHandle,
        shell_command: String,
        cols: u16,
        rows: u16,
    ) -> Result<String, String> {
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: rows.max(2),
                cols: cols.max(2),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("Failed to open PTY: {e}"))?;

        let mut cmd = CommandBuilder::new(&shell_command);
        if let Some(home) = dirs::home_dir() {
            cmd.cwd(home);
        }

        let _child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("Failed to spawn shell {shell_command}: {e}"))?;
        drop(pair.slave);

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| format!("Failed to clone PTY reader: {e}"))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| format!("Failed to acquire PTY writer: {e}"))?;

        let session_id = Uuid::new_v4().to_string();
        self.sessions
            .lock()
            .map_err(|e| e.to_string())?
            .insert(
                session_id.clone(),
                PtySession {
                    writer,
                    master: pair.master,
                },
            );

        let sid = session_id.clone();
        let sessions_ref = Arc::clone(&self.sessions);
        thread::spawn(move || {
            let mut buf = [0u8; 4096];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let data = String::from_utf8_lossy(&buf[..n]).to_string();
                        let _ = app.emit(
                            "pty-output",
                            PtyOutputPayload {
                                session_id: sid.clone(),
                                data,
                            },
                        );
                    }
                    Err(_) => break,
                }
            }
            if let Ok(mut map) = sessions_ref.lock() {
                map.remove(&sid);
            }
            let _ = app.emit("pty-exit", PtyExitPayload { session_id: sid });
        });

        Ok(session_id)
    }

    pub fn write(&self, session_id: &str, data: &str) -> Result<(), String> {
        let mut map = self.sessions.lock().map_err(|e| e.to_string())?;
        let session = map
            .get_mut(session_id)
            .ok_or_else(|| "PTY session not found".to_string())?;
        session
            .writer
            .write_all(data.as_bytes())
            .map_err(|e| format!("PTY write error: {e}"))?;
        session
            .writer
            .flush()
            .map_err(|e| format!("PTY flush error: {e}"))?;
        Ok(())
    }

    pub fn resize(&self, session_id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let mut map = self.sessions.lock().map_err(|e| e.to_string())?;
        let session = map
            .get_mut(session_id)
            .ok_or_else(|| "PTY session not found".to_string())?;
        session
            .master
            .resize(PtySize {
                rows: rows.max(2),
                cols: cols.max(2),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("PTY resize error: {e}"))?;
        Ok(())
    }

    pub fn close(&self, session_id: &str) -> Result<(), String> {
        let mut map = self.sessions.lock().map_err(|e| e.to_string())?;
        map.remove(session_id);
        Ok(())
    }
}
