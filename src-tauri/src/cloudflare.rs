use std::path::PathBuf;
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use crate::models::CloudflareStatus;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn silent_command(program: &PathBuf) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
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
                let connected = text.to_lowercase().contains("status update: connected")
                    || text.to_lowercase().contains("connected\n")
                    || first_line.to_lowercase().ends_with("connected")
                        && !first_line.to_lowercase().contains("disconnected");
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
