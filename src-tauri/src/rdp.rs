use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[allow(clippy::too_many_arguments)]
pub fn launch_rdp(
    host: &str,
    port: u16,
    username: Option<&str>,
    password: Option<&str>,
    width: Option<u16>,
    height: Option<u16>,
    fullscreen: bool,
    admin: bool,
    multimon: bool,
) -> Result<String, String> {
    #[cfg(not(windows))]
    {
        let _ = (host, port, username, password, width, height, fullscreen, admin, multimon);
        return Err("Native Windows RDP launcher requires Windows".to_string());
    }

    #[cfg(windows)]
    {
        let target = if port > 0 && port != 3389 {
            format!("{host}:{port}")
        } else {
            host.to_string()
        };

        if let (Some(u), Some(p)) = (
            username.map(str::trim).filter(|s| !s.is_empty()),
            password.filter(|s| !s.is_empty()),
        ) {
            let mut cmdkey = Command::new("cmdkey.exe");
            cmdkey.creation_flags(CREATE_NO_WINDOW);
            cmdkey
                .arg(format!("/generic:TERMSRV/{host}"))
                .arg(format!("/user:{u}"))
                .arg(format!("/pass:{p}"));
            let _ = cmdkey.output();
        }

        let mut mstsc = Command::new("mstsc.exe");
        mstsc.arg(format!("/v:{target}"));
        if fullscreen {
            mstsc.arg("/f");
        } else if let (Some(w), Some(h)) = (width, height) {
            if w >= 640 && h >= 480 {
                mstsc.arg(format!("/w:{w}")).arg(format!("/h:{h}"));
            }
        }
        if admin {
            mstsc.arg("/admin");
        }
        if multimon {
            mstsc.arg("/multimon");
        }

        let child = mstsc
            .spawn()
            .map_err(|e| format!("Failed to launch mstsc.exe: {e}"))?;

        Ok(format!("Launched Remote Desktop (PID {}) -> {target}", child.id()))
    }
}
