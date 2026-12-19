use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use crate::models::{CloudflareStatus, TunnelSessionInfo};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn silent_command(program: &PathBuf) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

pub struct ActiveTunnel {
    pub child: Child,
    pub logs: Arc<Mutex<Vec<String>>>,
}

#[derive(Default)]
pub struct TunnelManager {
    active: Mutex<HashMap<String, ActiveTunnel>>,
}

impl TunnelManager {
    /// Finds a free ephemeral TCP port on 127.0.0.1 and launches
    /// `cloudflared access tcp --hostname <hostname> --url 127.0.0.1:<free_port>`.
    pub fn start(
        &self,
        session_key: String,
        hostname: String,
        _protocol: String,
        custom_port: Option<u16>,
    ) -> Result<TunnelSessionInfo, String> {
        let bin = find_cloudflared()
            .ok_or_else(|| "cloudflared binary not found on system or in binaries/".to_string())?;

        let listener = TcpListener::bind("127.0.0.1:0")
            .map_err(|e| format!("Failed to allocate free local port: {e}"))?;
        let local_port = listener
            .local_addr()
            .map_err(|e| format!("Failed to read allocated local port: {e}"))?
            .port();
        drop(listener);

        let local_url = format!("127.0.0.1:{local_port}");
        let mut cmd = silent_command(&bin);
        cmd.arg("access")
            .arg("tcp")
            .arg("--hostname")
            .arg(&hostname);
        if let Some(p) = custom_port {
            if p > 0 {
                cmd.arg("--destination").arg(format!("{hostname}:{p}"));
            }
        }
        cmd.arg("--url")
            .arg(&local_url)
            .stdout(Stdio::null())
            .stderr(Stdio::piped());

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to start cloudflared tunnel: {e}"))?;

        let logs: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let (ready_tx, ready_rx) = mpsc::channel::<()>();

        if let Some(stderr) = child.stderr.take() {
            let logs_ref = Arc::clone(&logs);
            std::thread::spawn(move || {
                let reader = BufReader::new(stderr);
                let mut signaled = false;
                for line in reader.lines().map_while(Result::ok) {
                    if !signaled
                        && (line.contains("Start Websocket listener")
                            || line.to_lowercase().contains("listening"))
                    {
                        signaled = true;
                        let _ = ready_tx.send(());
                    }
                    if let Ok(mut buf) = logs_ref.lock() {
                        buf.push(line);
                        if buf.len() > 50 {
                            let excess = buf.len() - 50;
                            buf.drain(0..excess);
                        }
                    }
                }
            });
        }

        // Wait cleanly for cloudflared's stderr "Start Websocket listener" line without
        // sending a dummy TCP probe that could trip Cloudflare Access edge handshakes.
        let deadline = Instant::now() + Duration::from_secs(4);
        while Instant::now() < deadline {
            if let Ok(Some(status)) = child.try_wait() {
                let tail = logs
                    .lock()
                    .map(|b| b.join(" | "))
                    .unwrap_or_default();
                return Err(format!(
                    "cloudflared exited early ({status}) for {hostname}: {tail}"
                ));
            }
            if ready_rx.recv_timeout(Duration::from_millis(80)).is_ok() {
                break;
            }
        }

        self.stop_inner(&session_key);
        if let Ok(mut map) = self.active.lock() {
            map.insert(session_key.clone(), ActiveTunnel { child, logs });
        }

        Ok(TunnelSessionInfo {
            session_key,
            local_host: "127.0.0.1".to_string(),
            local_port,
            hostname,
        })
    }

    pub fn get_logs(&self, session_key: &str) -> Vec<String> {
        if let Ok(map) = self.active.lock() {
            if let Some(active) = map.get(session_key) {
                if let Ok(buf) = active.logs.lock() {
                    return buf.clone();
                }
            }
        }
        Vec::new()
    }

    pub fn stop(&self, session_key: &str) {
        self.stop_inner(session_key);
    }

    fn stop_inner(&self, session_key: &str) {
        if let Ok(mut map) = self.active.lock() {
            if let Some(mut active) = map.remove(session_key) {
                let _ = active.child.kill();
                let _ = active.child.wait();
            }
        }
    }

    pub fn stop_all(&self) {
        if let Ok(mut map) = self.active.lock() {
            for (_, mut active) in map.drain() {
                let _ = active.child.kill();
                let _ = active.child.wait();
            }
        }
    }
}

impl Drop for TunnelManager {
    fn drop(&mut self) {
        self.stop_all();
    }
}

fn find_cloudflared() -> Option<PathBuf> {
    if let Ok(exe_dir) = std::env::current_exe() {
        if let Some(parent) = exe_dir.parent() {
            let bundled = parent.join("binaries").join(if cfg!(windows) {
                "cloudflared.exe"
            } else {
                "cloudflared"
            });
            if bundled.exists() {
                return Some(bundled);
            }
        }
    }

    if let Some(path) = which_in_path(if cfg!(windows) {
        "cloudflared.exe"
    } else {
        "cloudflared"
    }) {
        return Some(path);
    }

    #[cfg(windows)]
    {
        let candidates = [
            r"C:\Windows\System32\cloudflared.exe",
            r"C:\Program Files\cloudflared\cloudflared.exe",
            r"C:\Program Files (x86)\cloudflared\cloudflared.exe",
        ];
        for c in candidates {
            let p = PathBuf::from(c);
            if p.exists() {
                return Some(p);
            }
        }
    }

    None
}

fn find_warp_cli() -> Option<PathBuf> {
    if let Some(path) = which_in_path(if cfg!(windows) {
        "warp-cli.exe"
    } else {
        "warp-cli"
    }) {
        return Some(path);
    }

    #[cfg(windows)]
    {
        let p = PathBuf::from(r"C:\Program Files\Cloudflare\Cloudflare WARP\warp-cli.exe");
        if p.exists() {
            return Some(p);
        }
    }

    None
}

fn which_in_path(binary: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let full = dir.join(binary);
        if full.exists() {
            return Some(full);
        }
    }
    None
}

pub fn get_status() -> CloudflareStatus {
    let cloudflared_path = find_cloudflared();
    let cloudflared_version = cloudflared_path.as_ref().and_then(|p| {
        let out = silent_command(p).arg("--version").output().ok()?;
        let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if s.is_empty() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            if err.is_empty() { None } else { Some(err) }
        } else {
            Some(s)
        }
    });

    let warp_path = find_warp_cli();
    let (warp_connected, warp_status_text) = match &warp_path {
        Some(p) => match silent_command(p).arg("status").output() {
            Ok(out) => {
                let text = format!(
                    "{}{}",
                    String::from_utf8_lossy(&out.stdout),
                    String::from_utf8_lossy(&out.stderr)
                )
                .trim()
                .to_string();
                let first_line = text
                    .lines()
                    .find(|l| !l.trim().is_empty())
                    .unwrap_or("Unknown")
                    .to_string();
                let lower = first_line.to_lowercase();
                let connected = text.to_lowercase().contains("status update: connected")
                    || (lower.ends_with("connected") && !lower.contains("disconnected"));
                (connected, first_line)
            }
            Err(e) => (false, format!("Error querying WARP: {e}")),
        },
        None => (false, "Not installed".to_string()),
    };

    CloudflareStatus {
        cloudflared_found: cloudflared_path.is_some(),
        cloudflared_path: cloudflared_path.map(|p| p.to_string_lossy().to_string()),
        cloudflared_version,
        warp_found: warp_path.is_some(),
        warp_path: warp_path.map(|p| p.to_string_lossy().to_string()),
        warp_connected,
        warp_status_text,
    }
}

pub fn toggle_warp(connect: bool) -> Result<CloudflareStatus, String> {
    let warp_path =
        find_warp_cli().ok_or_else(|| "Cloudflare WARP (warp-cli) is not installed".to_string())?;
    let action = if connect { "connect" } else { "disconnect" };
    let out = silent_command(&warp_path)
        .arg(action)
        .output()
        .map_err(|e| format!("Failed to run warp-cli {action}: {e}"))?;

    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let msg = if !stderr.is_empty() { stderr } else { stdout };
        return Err(format!("warp-cli {action} failed: {msg}"));
    }

    Ok(get_status())
}
