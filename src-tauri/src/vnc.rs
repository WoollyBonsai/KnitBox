use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::net::TcpStream;
use tokio::sync::mpsc;
use uuid::Uuid;
use vnc::{
    ClientKeyEvent, ClientMouseEvent, PixelFormat, VncConnector, VncEncoding, VncError, VncEvent,
    X11Event,
};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum VncFramePayload {
    Resolution {
        session_id: String,
        width: u16,
        height: u16,
    },
    RawRect {
        session_id: String,
        x: u16,
        y: u16,
        width: u16,
        height: u16,
        rgba_b64: String,
    },
    JpegRect {
        session_id: String,
        x: u16,
        y: u16,
        width: u16,
        height: u16,
        jpeg_b64: String,
    },
    CopyRect {
        session_id: String,
        dst_x: u16,
        dst_y: u16,
        src_x: u16,
        src_y: u16,
        width: u16,
        height: u16,
    },
    Error {
        session_id: String,
        message: String,
    },
    Closed {
        session_id: String,
    },
}

enum VncCmd {
    Key { keycode: u32, down: bool },
    Pointer { x: u16, y: u16, buttons: u8 },
    Clipboard(String),
    Refresh,
    Close,
}

#[derive(Default)]
pub struct VncManager {
    sessions: Arc<Mutex<HashMap<String, mpsc::UnboundedSender<VncCmd>>>>,
}

impl VncManager {
    #[allow(clippy::too_many_arguments)]
    pub async fn connect(
        &self,
        app: AppHandle,
        runtime: &tokio::runtime::Runtime,
        host: String,
        port: u16,
        username: Option<String>,
        password: Option<String>,
    ) -> Result<String, String> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let sessions = Arc::clone(&self.sessions);

        runtime.spawn(async move {
            let res = Self::connect_inner(app, sessions, host, port, username, password).await;
            let _ = tx.send(res);
        });

        rx.await
            .map_err(|_| "VNC connection task cancelled".to_string())?
    }

    async fn connect_inner(
        app: AppHandle,
        sessions: Arc<Mutex<HashMap<String, mpsc::UnboundedSender<VncCmd>>>>,
        host: String,
        port: u16,
        username: Option<String>,
        password: Option<String>,
    ) -> Result<String, String> {
        let stream = tokio::time::timeout(
            Duration::from_secs(12),
            TcpStream::connect((host.as_str(), port)),
        )
        .await
        .map_err(|_| format!("VNC connection timed out to {host}:{port}"))?
        .map_err(|e| format!("Failed to connect to {host}:{port}: {e}"))?;

        let pw_for_auth = password.clone().unwrap_or_default();
        let mut connector = VncConnector::new(stream)
            .set_auth_method(async move {
                if pw_for_auth.is_empty() {
                    Err(VncError::NoPassword)
                } else {
                    Ok(pw_for_auth)
                }
            })
            .add_encoding(VncEncoding::Tight)
            .add_encoding(VncEncoding::Zrle)
            .add_encoding(VncEncoding::CopyRect)
            .add_encoding(VncEncoding::Raw)
            .add_encoding(VncEncoding::DesktopSizePseudo)
            .add_encoding(VncEncoding::ExtendedDesktopSizePseudo)
            .allow_shared(true)
            .set_pixel_format(PixelFormat::rgba());

        if let (Some(u), Some(p)) = (
            username.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            password.as_deref().filter(|s| !s.is_empty()),
        ) {
            connector = connector.set_ard_credentials(u.to_string(), p.to_string());
        }

        let state = connector
            .build()
            .map_err(|e| format!("VNC config error: {e}"))?
            .try_start()
            .await
            .map_err(|e| match e {
                VncError::NoPassword => "AUTH_REQUIRED: Password required for VNC".to_string(),
                VncError::WrongPassword => "AUTH_REQUIRED: Incorrect VNC password".to_string(),
                VncError::ArdAuthFailed(msg) => {
                    format!("AUTH_REQUIRED: Apple ARD auth failed ({msg})")
                }
                other => format!("VNC handshake failed: {other}"),
            })?;

        let client = state
            .finish()
            .map_err(|e| format!("VNC startup error: {e}"))?;

        let (cmd_tx, mut cmd_rx) = mpsc::unbounded_channel::<VncCmd>();
        let session_id = Uuid::new_v4().to_string();
        if let Ok(mut map) = sessions.lock() {
            map.insert(session_id.clone(), cmd_tx);
        }

        // Request initial full framebuffer immediately
        let _ = client.input(X11Event::FullRefresh).await;

        let sid = session_id.clone();
        let sessions_ref = Arc::clone(&sessions);
        tokio::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_millis(33));
            loop {
                tokio::select! {
                    _ = ticker.tick() => {
                        if client.input(X11Event::Refresh).await.is_err() {
                            break;
                        }
                    }
                    Some(cmd) = cmd_rx.recv() => {
                        match cmd {
                            VncCmd::Key { keycode, down } => {
                                let _ = client.input(X11Event::KeyEvent(ClientKeyEvent { keycode, down })).await;
                            }
                            VncCmd::Pointer { x, y, buttons } => {
                                let _ = client.input(X11Event::PointerEvent(ClientMouseEvent {
                                    position_x: x,
                                    position_y: y,
                                    bottons: buttons,
                                })).await;
                            }
                            VncCmd::Clipboard(text) => {
                                let _ = client.input(X11Event::CopyText(text)).await;
                            }
                            VncCmd::Refresh => {
                                let _ = client.input(X11Event::FullRefresh).await;
                            }
                            VncCmd::Close => break,
                        }
                    }
                    ev = client.poll_event() => {
                        match ev {
                            Ok(Some(event)) => {
                                match event {
                                    VncEvent::SetResolution(screen) => {
                                        let _ = app.emit("vnc-event", VncFramePayload::Resolution {
                                            session_id: sid.clone(),
                                            width: screen.width,
                                            height: screen.height,
                                        });
                                    }
                                    VncEvent::DesktopUpdate(update) => {
                                        if let Some(layout) = update.layout {
                                            let _ = app.emit("vnc-event", VncFramePayload::Resolution {
                                                session_id: sid.clone(),
                                                width: layout.width,
                                                height: layout.height,
                                            });
                                        }
                                    }
                                    VncEvent::RawImage(rect, data) => {
                                        let _ = app.emit("vnc-event", VncFramePayload::RawRect {
                                            session_id: sid.clone(),
                                            x: rect.x,
                                            y: rect.y,
                                            width: rect.width,
                                            height: rect.height,
                                            rgba_b64: B64.encode(&data),
                                        });
                                    }
                                    VncEvent::JpegImage(rect, data) => {
                                        let _ = app.emit("vnc-event", VncFramePayload::JpegRect {
                                            session_id: sid.clone(),
                                            x: rect.x,
                                            y: rect.y,
                                            width: rect.width,
                                            height: rect.height,
                                            jpeg_b64: B64.encode(&data),
                                        });
                                    }
                                    VncEvent::Copy(dst, src) => {
                                        let _ = app.emit("vnc-event", VncFramePayload::CopyRect {
                                            session_id: sid.clone(),
                                            dst_x: dst.x,
                                            dst_y: dst.y,
                                            src_x: src.x,
                                            src_y: src.y,
                                            width: dst.width,
                                            height: dst.height,
                                        });
                                    }
                                    VncEvent::Error(msg) => {
                                        let _ = app.emit("vnc-event", VncFramePayload::Error {
                                            session_id: sid.clone(),
                                            message: msg,
                                        });
                                        break;
                                    }
                                    _ => {}
                                }
                            }
                            Ok(None) => {}
                            Err(e) => {
                                let _ = app.emit("vnc-event", VncFramePayload::Error {
                                    session_id: sid.clone(),
                                    message: e.to_string(),
                                });
                                break;
                            }
                        }
                    }
                }
            }
            if let Ok(mut map) = sessions_ref.lock() {
                map.remove(&sid);
            }
            let _ = client.close().await;
            let _ = app.emit("vnc-event", VncFramePayload::Closed { session_id: sid });
        });

        Ok(session_id)
    }

    pub fn send_key(&self, session_id: &str, keycode: u32, down: bool) -> Result<(), String> {
        let map = self.sessions.lock().map_err(|e| e.to_string())?;
        let tx = map.get(session_id).ok_or("VNC session not found")?;
        tx.send(VncCmd::Key { keycode, down })
            .map_err(|_| "VNC session closed".to_string())
    }

    pub fn send_pointer(&self, session_id: &str, x: u16, y: u16, buttons: u8) -> Result<(), String> {
        let map = self.sessions.lock().map_err(|e| e.to_string())?;
        let tx = map.get(session_id).ok_or("VNC session not found")?;
        tx.send(VncCmd::Pointer { x, y, buttons })
            .map_err(|_| "VNC session closed".to_string())
    }

    pub fn send_clipboard(&self, session_id: &str, text: String) -> Result<(), String> {
        let map = self.sessions.lock().map_err(|e| e.to_string())?;
        let tx = map.get(session_id).ok_or("VNC session not found")?;
        tx.send(VncCmd::Clipboard(text))
            .map_err(|_| "VNC session closed".to_string())
    }

    pub fn refresh(&self, session_id: &str) -> Result<(), String> {
        let map = self.sessions.lock().map_err(|e| e.to_string())?;
        let tx = map.get(session_id).ok_or("VNC session not found")?;
        tx.send(VncCmd::Refresh)
            .map_err(|_| "VNC session closed".to_string())
    }

    pub fn close(&self, session_id: &str) {
        if let Ok(mut map) = self.sessions.lock() {
            if let Some(tx) = map.remove(session_id) {
                let _ = tx.send(VncCmd::Close);
            }
        }
    }
}
