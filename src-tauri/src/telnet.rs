use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::ipc::{Channel, InvokeResponseBody};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::mpsc;
use uuid::Uuid;

const IAC: u8 = 255;
const DONT: u8 = 254;
const DO: u8 = 253;
const WONT: u8 = 252;
const WILL: u8 = 251;
const SB: u8 = 250;
const SE: u8 = 240;

const OPT_ECHO: u8 = 1;
const OPT_SGA: u8 = 3;

#[derive(Default)]
pub struct TelnetManager {
    sessions: Arc<Mutex<HashMap<String, mpsc::UnboundedSender<Option<Vec<u8>>>>>>,
}

impl TelnetManager {
    pub async fn connect(
        &self,
        runtime: &tokio::runtime::Runtime,
        host: String,
        port: u16,
        on_data: Channel<InvokeResponseBody>,
    ) -> Result<String, String> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let sessions = Arc::clone(&self.sessions);

        runtime.spawn(async move {
            let res = Self::connect_inner(sessions, host, port, on_data).await;
            let _ = tx.send(res);
        });

        rx.await
            .map_err(|_| "Telnet connection task cancelled".to_string())?
    }

    async fn connect_inner(
        sessions: Arc<Mutex<HashMap<String, mpsc::UnboundedSender<Option<Vec<u8>>>>>>,
        host: String,
        port: u16,
        on_data: Channel<InvokeResponseBody>,
    ) -> Result<String, String> {
        let stream = tokio::time::timeout(
            Duration::from_secs(12),
            TcpStream::connect((host.as_str(), port)),
        )
        .await
        .map_err(|_| format!("Telnet connection timed out to {host}:{port}"))?
        .map_err(|e| format!("Failed to connect Telnet to {host}:{port}: {e}"))?;

        let _ = stream.set_nodelay(true);
        let (mut reader, mut writer) = stream.into_split();

        let session_id = Uuid::new_v4().to_string();
        let (cmd_tx, mut cmd_rx) = mpsc::unbounded_channel::<Option<Vec<u8>>>();
        if let Ok(mut map) = sessions.lock() {
            map.insert(session_id.clone(), cmd_tx);
        }

        let sid = session_id.clone();
        let sessions_ref = Arc::clone(&sessions);

        tokio::spawn(async move {
            let mut buf = [0u8; 4096];
            let mut in_iac = false;
            let mut iac_cmd: Option<u8> = None;
            let mut in_sb = false;
            let mut sb_iac = false;

            loop {
                tokio::select! {
                    Some(msg) = cmd_rx.recv() => {
                        match msg {
                            Some(data) => {
                                if writer.write_all(&data).await.is_err() {
                                    break;
                                }
                            }
                            None => break,
                        }
                    }
                    read_res = reader.read(&mut buf) => {
                        match read_res {
                            Ok(0) | Err(_) => break,
                            Ok(n) => {
                                let mut clean = Vec::with_capacity(n);
                                let mut replies = Vec::new();
                                for &b in &buf[..n] {
                                    if in_sb {
                                        if sb_iac {
                                            sb_iac = false;
                                            if b == SE {
                                                in_sb = false;
                                            }
                                        } else if b == IAC {
                                            sb_iac = true;
                                        }
                                        continue;
                                    }
                                    if let Some(cmd) = iac_cmd.take() {
                                        let opt = b;
                                        match cmd {
                                            DO => {
                                                if opt == OPT_SGA {
                                                    replies.extend_from_slice(&[IAC, WILL, opt]);
                                                } else {
                                                    replies.extend_from_slice(&[IAC, WONT, opt]);
                                                }
                                            }
                                            WILL => {
                                                if opt == OPT_ECHO || opt == OPT_SGA {
                                                    replies.extend_from_slice(&[IAC, DO, opt]);
                                                } else {
                                                    replies.extend_from_slice(&[IAC, DONT, opt]);
                                                }
                                            }
                                            _ => {}
                                        }
                                        continue;
                                    }
                                    if in_iac {
                                        in_iac = false;
                                        match b {
                                            IAC => clean.push(IAC),
                                            DO | DONT | WILL | WONT => iac_cmd = Some(b),
                                            SB => in_sb = true,
                                            _ => {}
                                        }
                                        continue;
                                    }
                                    if b == IAC {
                                        in_iac = true;
                                    } else {
                                        clean.push(b);
                                    }
                                }
                                if !replies.is_empty() {
                                    let _ = writer.write_all(&replies).await;
                                }
                                if !clean.is_empty() {
                                    let _ = on_data.send(InvokeResponseBody::Raw(clean));
                                }
                            }
                        }
                    }
                }
            }

            if let Ok(mut map) = sessions_ref.lock() {
                map.remove(&sid);
            }
            let _ = on_data.send(InvokeResponseBody::Raw(b"\r\n\x1b[90m[Telnet connection closed]\x1b[0m\r\n".to_vec()));
        });

        Ok(session_id)
    }

    pub fn write(&self, session_id: &str, data: &str) -> Result<(), String> {
        let map = self.sessions.lock().map_err(|e| e.to_string())?;
        let tx = map.get(session_id).ok_or("Telnet session not found")?;
        tx.send(Some(data.as_bytes().to_vec()))
            .map_err(|_| "Telnet session closed".to_string())
    }

    pub fn close(&self, session_id: &str) {
        if let Ok(mut map) = self.sessions.lock() {
            if let Some(tx) = map.remove(session_id) {
                let _ = tx.send(None);
            }
        }
    }
}
