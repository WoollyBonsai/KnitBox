use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use russh::client::{self, AuthResult, KeyboardInteractiveAuthResponse};
use russh::keys::{load_secret_key, HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::{ChannelMsg, Disconnect};
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::sync::mpsc;
use uuid::Uuid;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SshOutputPayload {
    session_id: String,
    data: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SshExitPayload {
    session_id: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshConnectResult {
    pub session_id: String,
    pub key_type: String,
    pub fingerprint: String,
}

enum SshCommand {
    Data(Vec<u8>),
    Resize { cols: u32, rows: u32 },
    Close,
}

struct SshClientHandler {
    host_key_info: Arc<Mutex<Option<(String, String)>>>,
}

impl client::Handler for SshClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let pk = server_public_key.public_key();
        let algo = pk.algorithm().to_string();
        let fp = pk.fingerprint(HashAlg::Sha256).to_string();
        if let Ok(mut guard) = self.host_key_info.lock() {
            *guard = Some((algo, fp));
        }
        Ok(true)
    }
}

pub struct SshManager {
    runtime: tokio::runtime::Runtime,
    sessions: Arc<Mutex<HashMap<String, mpsc::UnboundedSender<SshCommand>>>>,
}

impl Default for SshManager {
    fn default() -> Self {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .expect("Failed to initialize Tokio runtime for SSH");
        Self {
            runtime,
            sessions: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

impl SshManager {
    #[allow(clippy::too_many_arguments)]
    pub async fn connect(
        &self,
        app: AppHandle,
        host: String,
        port: u16,
        username: String,
        password: Option<String>,
        private_key_path: Option<String>,
        passphrase: Option<String>,
        cols: u16,
        rows: u16,
    ) -> Result<SshConnectResult, String> {
        let (tx_res, rx_res) = tokio::sync::oneshot::channel();
        let sessions = Arc::clone(&self.sessions);

        self.runtime.spawn(async move {
            let res = Self::connect_inner(
                app,
                sessions,
                host,
                port,
                username,
                password,
                private_key_path,
                passphrase,
                cols,
                rows,
            )
            .await;
            let _ = tx_res.send(res);
        });

        rx_res
            .await
            .map_err(|_| "SSH connection task cancelled".to_string())?
    }

    #[allow(clippy::too_many_arguments)]
    async fn connect_inner(
        app: AppHandle,
        sessions: Arc<Mutex<HashMap<String, mpsc::UnboundedSender<SshCommand>>>>,
        host: String,
        port: u16,
        username: String,
        password: Option<String>,
        private_key_path: Option<String>,
        passphrase: Option<String>,
        cols: u16,
        rows: u16,
    ) -> Result<SshConnectResult, String> {
        let user = username.trim().to_string();
        if user.is_empty() {
            return Err("AUTH_REQUIRED: Username is required for SSH".to_string());
        }

        let config = Arc::new(client::Config {
            inactivity_timeout: Some(Duration::from_secs(3600)),
            keepalive_interval: Some(Duration::from_secs(25)),
            keepalive_max: 4,
            ..Default::default()
        });

        let host_key_info = Arc::new(Mutex::new(None));
        let handler = SshClientHandler {
            host_key_info: Arc::clone(&host_key_info),
        };

        let target = (host.as_str(), port);
        let mut session = tokio::time::timeout(
            Duration::from_secs(15),
            client::connect(config, target, handler),
        )
        .await
        .map_err(|_| format!("Connection timed out connecting to {host}:{port}"))?
        .map_err(|e| format!("Failed to connect to {host}:{port}: {e}"))?;

        let mut authed = false;

        // 1. Explicit private key path if supplied
        if let Some(key_path) = private_key_path.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let pass = passphrase.as_deref().filter(|s| !s.is_empty());
            let key_pair = load_secret_key(key_path, pass)
                .map_err(|e| format!("Failed to load private key '{key_path}': {e}"))?;
            let rsa_hash = session
                .best_supported_rsa_hash()
                .await
                .map_err(|e| format!("SSH key negotiation error: {e}"))?
                .flatten();
            let res = session
                .authenticate_publickey(
                    user.clone(),
                    PrivateKeyWithHashAlg::new(Arc::new(key_pair), rsa_hash),
                )
                .await
                .map_err(|e| format!("Public key auth failed: {e}"))?;
            if res.success() {
                authed = true;
            }
        }

        // 2. Password + Keyboard-Interactive fallback if supplied
        if !authed {
            if let Some(pw) = password.as_deref().filter(|s| !s.is_empty()) {
                let res = session
                    .authenticate_password(user.clone(), pw.to_string())
                    .await
                    .map_err(|e| format!("Password auth error: {e}"))?;
                if matches!(res, AuthResult::Success) {
                    authed = true;
                } else {
                    // Many Linux/BSD servers disable `password` and use `keyboard-interactive`
                    if let Ok(mut kb) = session
                        .authenticate_keyboard_interactive_start(user.clone(), None::<String>)
                        .await
                    {
                        for _ in 0..4 {
                            match kb {
                                KeyboardInteractiveAuthResponse::Success => {
                                    authed = true;
                                    break;
                                }
                                KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. } => {
                                    let answers: Vec<String> =
                                        prompts.iter().map(|_| pw.to_string()).collect();
                                    match session
                                        .authenticate_keyboard_interactive_respond(answers)
                                        .await
                                    {
                                        Ok(next) => kb = next,
                                        Err(_) => break,
                                    }
                                }
                                KeyboardInteractiveAuthResponse::Failure { .. } => break,
                            }
                        }
                    }
                }
                if !authed {
                    return Err("AUTH_REQUIRED: Authentication rejected (check username/password)".to_string());
                }
            }
        }

        // 3. Auto-try unencrypted default keys in ~/.ssh/ when no explicit creds provided
        if !authed && password.as_deref().unwrap_or("").is_empty() && private_key_path.as_deref().unwrap_or("").is_empty() {
            if let Some(home) = dirs::home_dir() {
                let ssh_dir = home.join(".ssh");
                for name in ["id_ed25519", "id_ecdsa", "id_rsa"] {
                    let candidate: PathBuf = ssh_dir.join(name);
                    if !candidate.exists() {
                        continue;
                    }
                    if let Ok(key_pair) = load_secret_key(&candidate, None) {
                        let rsa_hash = session
                            .best_supported_rsa_hash()
                            .await
                            .ok()
                            .flatten()
                            .flatten();
                        if let Ok(res) = session
                            .authenticate_publickey(
                                user.clone(),
                                PrivateKeyWithHashAlg::new(Arc::new(key_pair), rsa_hash),
                            )
                            .await
                        {
                            if res.success() {
                                authed = true;
                                break;
                            }
                        }
                    }
                }
            }
        }

        // 4. Last-ditch "none" auth (for keyless local/container setups)
        if !authed && password.as_deref().unwrap_or("").is_empty() && private_key_path.as_deref().unwrap_or("").is_empty() {
            if let Ok(AuthResult::Success) = session.authenticate_none(user.clone()).await {
                authed = true;
            }
        }

        if !authed {
            return Err("AUTH_REQUIRED: Enter password or select an SSH private key".to_string());
        }

        let channel = session
            .channel_open_session()
            .await
            .map_err(|e| format!("Failed to open SSH session channel: {e}"))?;

        channel
            .request_pty(
                true,
                "xterm-256color",
                cols.max(2) as u32,
                rows.max(2) as u32,
                0,
                0,
                &[],
            )
            .await
            .map_err(|e| format!("Failed to allocate remote PTY: {e}"))?;

        channel
            .request_shell(true)
            .await
            .map_err(|e| format!("Failed to start remote shell: {e}"))?;

        let (mut read_half, write_half) = channel.split();
        let (cmd_tx, mut cmd_rx) = mpsc::unbounded_channel::<SshCommand>();
        let session_id = Uuid::new_v4().to_string();

        if let Ok(mut map) = sessions.lock() {
            map.insert(session_id.clone(), cmd_tx);
        }

        let sid = session_id.clone();
        let sessions_ref = Arc::clone(&sessions);
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    Some(cmd) = cmd_rx.recv() => {
                        match cmd {
                            SshCommand::Data(bytes) => {
                                if write_half.data(&bytes[..]).await.is_err() {
                                    break;
                                }
                            }
                            SshCommand::Resize { cols, rows } => {
                                let _ = write_half.window_change(cols, rows, 0, 0).await;
                            }
                            SshCommand::Close => {
                                let _ = write_half.eof().await;
                                break;
                            }
                        }
                    }
                    msg = read_half.wait() => {
                        match msg {
                            Some(ChannelMsg::Data { data }) => {
                                let text = String::from_utf8_lossy(&data).to_string();
                                let _ = app.emit("ssh-output", SshOutputPayload {
                                    session_id: sid.clone(),
                                    data: text,
                                });
                            }
                            Some(ChannelMsg::ExtendedData { data, .. }) => {
                                let text = String::from_utf8_lossy(&data).to_string();
                                let _ = app.emit("ssh-output", SshOutputPayload {
                                    session_id: sid.clone(),
                                    data: text,
                                });
                            }
                            Some(ChannelMsg::Eof)
                            | Some(ChannelMsg::Close)
                            | Some(ChannelMsg::ExitStatus { .. })
                            | None => break,
                            _ => {}
                        }
                    }
                }
            }
            if let Ok(mut map) = sessions_ref.lock() {
                map.remove(&sid);
            }
            let _ = session
                .disconnect(Disconnect::ByApplication, "", "en")
                .await;
            let _ = app.emit("ssh-exit", SshExitPayload { session_id: sid });
        });

        let (key_type, fingerprint) = host_key_info
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .unwrap_or_else(|| ("unknown".to_string(), "".to_string()));

        Ok(SshConnectResult {
            session_id,
            key_type,
            fingerprint,
        })
    }

    pub fn write(&self, session_id: &str, data: &str) -> Result<(), String> {
        let map = self.sessions.lock().map_err(|e| e.to_string())?;
        let tx = map
            .get(session_id)
            .ok_or_else(|| "SSH session not found".to_string())?;
        tx.send(SshCommand::Data(data.as_bytes().to_vec()))
            .map_err(|_| "SSH session closed".to_string())
    }

    pub fn resize(&self, session_id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let map = self.sessions.lock().map_err(|e| e.to_string())?;
        let tx = map
            .get(session_id)
            .ok_or_else(|| "SSH session not found".to_string())?;
        tx.send(SshCommand::Resize {
            cols: cols.max(2) as u32,
            rows: rows.max(2) as u32,
        })
        .map_err(|_| "SSH session closed".to_string())
    }

    pub fn close(&self, session_id: &str) -> Result<(), String> {
        let mut map = self.sessions.lock().map_err(|e| e.to_string())?;
        if let Some(tx) = map.remove(session_id) {
            let _ = tx.send(SshCommand::Close);
        }
        Ok(())
    }
}
