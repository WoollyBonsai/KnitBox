use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use serde::Serialize;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::sync::Mutex as AsyncMutex;
use uuid::Uuid;

use crate::models::FsEntry;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FtpConnectResult {
    pub session_id: String,
    pub cwd: String,
}

struct FtpSession {
    control_host: String,
    reader: BufReader<tokio::net::tcp::OwnedReadHalf>,
    writer: tokio::net::tcp::OwnedWriteHalf,
}

#[derive(Default)]
pub struct FtpManager {
    sessions: Arc<StdMutex<HashMap<String, Arc<AsyncMutex<FtpSession>>>>>,
}

async fn read_reply(reader: &mut BufReader<tokio::net::tcp::OwnedReadHalf>) -> Result<(u16, String), String> {
    let mut lines = Vec::new();
    let mut first_code: Option<u16> = None;

    loop {
        let mut line = String::new();
        let n = tokio::time::timeout(Duration::from_secs(15), reader.read_line(&mut line))
            .await
            .map_err(|_| "FTP response timed out".to_string())?
            .map_err(|e| format!("FTP read error: {e}"))?;
        if n == 0 {
            return Err("FTP server closed control connection".to_string());
        }
        let trimmed = line.trim_end_matches(&['\r', '\n'][..]).to_string();
        if trimmed.len() >= 3 && trimmed.as_bytes()[..3].iter().all(|c| c.is_ascii_digit()) {
            let code: u16 = trimmed[..3].parse().unwrap_or(0);
            if first_code.is_none() {
                first_code = Some(code);
            }
            let sep = trimmed.as_bytes().get(3).copied().unwrap_or(b' ');
            lines.push(trimmed);
            if Some(code) == first_code && sep == b' ' {
                return Ok((code, lines.join("\n")));
            }
        } else {
            lines.push(trimmed);
        }
    }
}

async fn send_cmd(sess: &mut FtpSession, cmd: &str) -> Result<(u16, String), String> {
    sess.writer
        .write_all(format!("{cmd}\r\n").as_bytes())
        .await
        .map_err(|e| format!("FTP write failed: {e}"))?;
    sess.writer
        .flush()
        .await
        .map_err(|e| format!("FTP flush failed: {e}"))?;
    read_reply(&mut sess.reader).await
}

fn parse_pasv_port(resp: &str) -> Option<u16> {
    let start = resp.find('(')?;
    let end = resp[start + 1..].find(')')?;
    let parts: Vec<u16> = resp[start + 1..start + 1 + end]
        .split(',')
        .filter_map(|p| p.trim().parse::<u16>().ok())
        .collect();
    if parts.len() >= 6 {
        Some((parts[4] << 8) | parts[5])
    } else {
        None
    }
}

fn parse_epsv_port(resp: &str) -> Option<u16> {
    let start = resp.find("|||")?;
    let rest = &resp[start + 3..];
    let end = rest.find('|')?;
    rest[..end].parse::<u16>().ok()
}

async fn open_pasv_stream(sess: &mut FtpSession) -> Result<TcpStream, String> {
    // Prefer EPSV (works cleanly through NAT and local Cloudflared tunnels), fallback to PASV
    let port = match send_cmd(sess, "EPSV").await {
        Ok((229, msg)) => parse_epsv_port(&msg),
        _ => None,
    };

    let data_port = if let Some(p) = port {
        p
    } else {
        let (code, msg) = send_cmd(sess, "PASV").await?;
        if code != 227 {
            return Err(format!("FTP PASV failed ({code}): {msg}"));
        }
        parse_pasv_port(&msg).ok_or_else(|| format!("Invalid PASV response: {msg}"))?
    };

    tokio::time::timeout(
        Duration::from_secs(12),
        TcpStream::connect((sess.control_host.as_str(), data_port)),
    )
    .await
    .map_err(|_| format!("FTP data connection timed out ({data_port})"))?
    .map_err(|e| format!("FTP data socket failed ({data_port}): {e}"))
}

fn join_ftp_path(base: &str, name: &str) -> String {
    if base == "/" {
        format!("/{name}")
    } else {
        format!("{}/{}", base.trim_end_matches('/'), name)
    }
}

fn parse_ftp_listing(raw: &str, cwd: &str) -> Vec<FsEntry> {
    let mut out = Vec::new();
    for line in raw.lines().map(str::trim).filter(|l| !l.is_empty()) {
        // Unix style: drwxr-xr-x 2 user group 4096 Dec 19 10:00 folder
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() >= 9 && (line.starts_with('d') || line.starts_with('-') || line.starts_with('l')) {
            let perms = parts[0].to_string();
            let is_dir = perms.starts_with('d');
            let size = parts[4].parse::<u64>().unwrap_or(0);
            // Find start of filename after the 8th column
            let name = parts[8..].join(" ");
            let clean_name = name.split(" -> ").next().unwrap_or(&name).to_string();
            if clean_name == "." || clean_name == ".." {
                continue;
            }
            out.push(FsEntry {
                path: join_ftp_path(cwd, &clean_name),
                name: clean_name,
                is_dir,
                size,
                modified: None,
                permissions: perms,
            });
            continue;
        }

        // Windows IIS style: 12-19-26 10:00AM <DIR> FolderName
        if parts.len() >= 4 {
            let is_dir = parts[2].eq_ignore_ascii_case("<DIR>");
            let size = if is_dir { 0 } else { parts[2].parse::<u64>().unwrap_or(0) };
            let name = parts[3..].join(" ");
            if name != "." && name != ".." {
                out.push(FsEntry {
                    path: join_ftp_path(cwd, &name),
                    name,
                    is_dir,
                    size,
                    modified: None,
                    permissions: if is_dir { "drwxr-xr-x".into() } else { "-rw-r--r--".into() },
                });
            }
        }
    }
    out.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });
    out
}

impl FtpManager {
    pub async fn connect(
        &self,
        runtime: &tokio::runtime::Runtime,
        host: String,
        port: u16,
        username: Option<String>,
        password: Option<String>,
    ) -> Result<FtpConnectResult, String> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let sessions = Arc::clone(&self.sessions);

        runtime.spawn(async move {
            let res = Self::connect_inner(sessions, host, port, username, password).await;
            let _ = tx.send(res);
        });

        rx.await
            .map_err(|_| "FTP task cancelled".to_string())?
    }

    async fn connect_inner(
        sessions: Arc<StdMutex<HashMap<String, Arc<AsyncMutex<FtpSession>>>>>,
        host: String,
        port: u16,
        username: Option<String>,
        password: Option<String>,
    ) -> Result<FtpConnectResult, String> {
        let stream = tokio::time::timeout(
            Duration::from_secs(12),
            TcpStream::connect((host.as_str(), port)),
        )
        .await
        .map_err(|_| format!("FTP connection timed out to {host}:{port}"))?
        .map_err(|e| format!("Failed to connect FTP to {host}:{port}: {e}"))?;

        let (r, w) = stream.into_split();
        let mut sess = FtpSession {
            control_host: host,
            reader: BufReader::new(r),
            writer: w,
        };

        let (greet_code, greet_msg) = read_reply(&mut sess.reader).await?;
        if greet_code >= 400 {
            return Err(format!("FTP rejected connection ({greet_code}): {greet_msg}"));
        }

        let user = username
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("anonymous");
        let (u_code, u_msg) = send_cmd(&mut sess, &format!("USER {user}")).await?;
        if u_code == 331 {
            let pass = password.as_deref().unwrap_or("anonymous@knitbox.local");
            let (p_code, p_msg) = send_cmd(&mut sess, &format!("PASS {pass}")).await?;
            if p_code >= 400 {
                return Err(format!("AUTH_REQUIRED: FTP login rejected ({p_code}): {p_msg}"));
            }
        } else if u_code >= 400 {
            return Err(format!("AUTH_REQUIRED: FTP user rejected ({u_code}): {u_msg}"));
        }

        let _ = send_cmd(&mut sess, "TYPE I").await;
        let cwd = match send_cmd(&mut sess, "PWD").await {
            Ok((257, msg)) => {
                if let (Some(a), Some(b)) = (msg.find('"'), msg.rfind('"')) {
                    if b > a {
                        msg[a + 1..b].to_string()
                    } else {
                        "/".to_string()
                    }
                } else {
                    "/".to_string()
                }
            }
            _ => "/".to_string(),
        };

        let sid = Uuid::new_v4().to_string();
        if let Ok(mut map) = sessions.lock() {
            map.insert(sid.clone(), Arc::new(AsyncMutex::new(sess)));
        }

        Ok(FtpConnectResult { session_id: sid, cwd })
    }

    fn get_sess(&self, session_id: &str) -> Result<Arc<AsyncMutex<FtpSession>>, String> {
        let map = self.sessions.lock().map_err(|e| e.to_string())?;
        map.get(session_id)
            .cloned()
            .ok_or_else(|| "FTP session not found".to_string())
    }

    pub async fn list_dir(
        &self,
        runtime: &tokio::runtime::Runtime,
        session_id: String,
        path: String,
    ) -> Result<(String, Vec<FsEntry>), String> {
        let sess_arc = self.get_sess(&session_id)?;
        let (tx, rx) = tokio::sync::oneshot::channel();
        runtime.spawn(async move {
            let res = async {
                let mut sess = sess_arc.lock().await;
                if !path.trim().is_empty() {
                    let (c, m) = send_cmd(&mut sess, &format!("CWD {path}")).await?;
                    if c >= 400 {
                        return Err(format!("FTP CWD failed ({c}): {m}"));
                    }
                }
                let cwd = match send_cmd(&mut sess, "PWD").await {
                    Ok((257, msg)) => {
                        if let (Some(a), Some(b)) = (msg.find('"'), msg.rfind('"')) {
                            if b > a { msg[a + 1..b].to_string() } else { path.clone() }
                        } else { path.clone() }
                    }
                    _ => path.clone(),
                };
                let mut data_stream = open_pasv_stream(&mut sess).await?;
                let (lc, lm) = send_cmd(&mut sess, "LIST").await?;
                if lc >= 400 {
                    return Err(format!("FTP LIST failed ({lc}): {lm}"));
                }
                let mut raw_bytes = Vec::new();
                data_stream
                    .read_to_end(&mut raw_bytes)
                    .await
                    .map_err(|e| format!("FTP listing transfer failed: {e}"))?;
                drop(data_stream);
                let _ = read_reply(&mut sess.reader).await;
                let text = String::from_utf8_lossy(&raw_bytes);
                Ok((cwd.clone(), parse_ftp_listing(&text, &cwd)))
            }
            .await;
            let _ = tx.send(res);
        });
        rx.await.map_err(|_| "FTP task cancelled".to_string())?
    }

    pub async fn mkdir(
        &self,
        runtime: &tokio::runtime::Runtime,
        session_id: String,
        path: String,
    ) -> Result<(), String> {
        let sess_arc = self.get_sess(&session_id)?;
        let (tx, rx) = tokio::sync::oneshot::channel();
        runtime.spawn(async move {
            let mut sess = sess_arc.lock().await;
            let res = send_cmd(&mut sess, &format!("MKD {path}")).await.and_then(|(c, m)| {
                if c >= 400 { Err(format!("FTP MKD failed ({c}): {m}")) } else { Ok(()) }
            });
            let _ = tx.send(res);
        });
        rx.await.map_err(|_| "FTP task cancelled".to_string())?
    }

    pub async fn delete(
        &self,
        runtime: &tokio::runtime::Runtime,
        session_id: String,
        path: String,
        is_dir: bool,
    ) -> Result<(), String> {
        let sess_arc = self.get_sess(&session_id)?;
        let (tx, rx) = tokio::sync::oneshot::channel();
        runtime.spawn(async move {
            let mut sess = sess_arc.lock().await;
            let cmd = if is_dir { format!("RMD {path}") } else { format!("DELE {path}") };
            let res = send_cmd(&mut sess, &cmd).await.and_then(|(c, m)| {
                if c >= 400 { Err(format!("FTP delete failed ({c}): {m}")) } else { Ok(()) }
            });
            let _ = tx.send(res);
        });
        rx.await.map_err(|_| "FTP task cancelled".to_string())?
    }

    pub async fn download(
        &self,
        runtime: &tokio::runtime::Runtime,
        session_id: String,
        remote_path: String,
        local_path: String,
    ) -> Result<u64, String> {
        let sess_arc = self.get_sess(&session_id)?;
        let (tx, rx) = tokio::sync::oneshot::channel();
        runtime.spawn(async move {
            let res = async {
                let mut sess = sess_arc.lock().await;
                let mut data_stream = open_pasv_stream(&mut sess).await?;
                let (c, m) = send_cmd(&mut sess, &format!("RETR {remote_path}")).await?;
                if c >= 400 {
                    return Err(format!("FTP RETR failed ({c}): {m}"));
                }
                let mut file = tokio::fs::File::create(&local_path)
                    .await
                    .map_err(|e| format!("Failed creating local file: {e}"))?;
                let copied = tokio::io::copy(&mut data_stream, &mut file)
                    .await
                    .map_err(|e| format!("FTP download transfer failed: {e}"))?;
                drop(data_stream);
                let _ = read_reply(&mut sess.reader).await;
                Ok(copied)
            }
            .await;
            let _ = tx.send(res);
        });
        rx.await.map_err(|_| "FTP task cancelled".to_string())?
    }

    pub async fn upload(
        &self,
        runtime: &tokio::runtime::Runtime,
        session_id: String,
        local_path: String,
        remote_path: String,
    ) -> Result<u64, String> {
        let sess_arc = self.get_sess(&session_id)?;
        let (tx, rx) = tokio::sync::oneshot::channel();
        runtime.spawn(async move {
            let res = async {
                if !Path::new(&local_path).exists() {
                    return Err(format!("Local file not found: {local_path}"));
                }
                let mut sess = sess_arc.lock().await;
                let mut data_stream = open_pasv_stream(&mut sess).await?;
                let (c, m) = send_cmd(&mut sess, &format!("STOR {remote_path}")).await?;
                if c >= 400 {
                    return Err(format!("FTP STOR failed ({c}): {m}"));
                }
                let mut file = tokio::fs::File::open(&local_path)
                    .await
                    .map_err(|e| format!("Failed reading local file: {e}"))?;
                let copied = tokio::io::copy(&mut file, &mut data_stream)
                    .await
                    .map_err(|e| format!("FTP upload transfer failed: {e}"))?;
                let _ = data_stream.shutdown().await;
                drop(data_stream);
                let _ = read_reply(&mut sess.reader).await;
                Ok(copied)
            }
            .await;
            let _ = tx.send(res);
        });
        rx.await.map_err(|_| "FTP task cancelled".to_string())?
    }

    pub fn close(&self, session_id: &str) {
        if let Ok(mut map) = self.sessions.lock() {
            map.remove(session_id);
        }
    }
}
