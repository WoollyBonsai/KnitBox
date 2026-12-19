# KnitBox

An open-source, all-in-one remote access client built with **Tauri v2**, **Rust**, **React/TypeScript**, and **xterm.js** — designed with a sleek Termius-inspired workspace and licensed under **GPL-3.0**.

> **Status:** Early active development (Windows-first, architected for future cross-platform support).

## Planned Features

- **Native Rust Protocols (no external wrappers where avoidable)**
  - **SSH** (`russh`) with jump hosts, port forwarding, snippets, and agent/key vault
  - **SFTP / FTP / FTPS** (`russh-sftp`, `suppaftp`) dual-pane file manager
  - **RDP** (`IronRDP` — pure Rust RDP stack)
  - **VNC** (pure Rust RFB client / canvas renderer)
  - **Local Shells** (PowerShell, CMD, WSL) via integrated PTY (`portable-pty`)
  - **Telnet & Serial (COM)** support
- **Integrated Browser** — native child WebView2 tabs inside the workspace
- **X11 Server Integration** — SSH X11 forwarding with Windows X11 server integration (TBD: in-tree vs optional module)
- **Cloudflare Integration**
  - Managed **`cloudflared` tunnels** (`access tcp / udp / http / ssh / rdp`)
  - **Cloudflare WARP** status & one-click toggle (detects installed `warp-cli`; optional official installer trigger)
- **Persistence & Security**
  - All data stored outside the install directory (`%APPDATA%\KnitBox` / `%LOCALAPPDATA%\KnitBox`)
  - SQLite with automatic schema migrations & pre-migration backups
  - Encrypted secrets vault (Windows DPAPI / Argon2id + AES-256-GCM)
- **Updates & Packaging**
  - **NSIS `.exe` installer** (with Ed25519-signed Tauri auto-updater via GitHub Releases)
  - **MSIX packaging** (`AppxManifest.xml` + `makeappx.exe` script for Microsoft Store publishing)

## Architecture Notes

- **Why IronRDP instead of RustDesk?** RustDesk uses its own custom remote-desktop protocol rather than standard Microsoft RDP. `IronRDP` (by Devolutions, Apache-2.0/MIT) is the standard pure-Rust RDP implementation.
- **MSIX vs NSIS:** Microsoft Store MSIX packages are signed free by Microsoft during Store certification (no SmartScreen warnings). Sideloaded MSIX files from GitHub still require a trusted certificate, and Store apps disable self-updaters, so KnitBox keeps both pipelines ready.
- **Cloudflare WARP:** Proprietary software requiring a Windows kernel/system service (`warp-svc`). KnitBox detects and controls WARP via `warp-cli` rather than redistributing Cloudflare's proprietary installer inside a GPL-3.0 package.

## Development

```powershell
# Install frontend dependencies
npm install

# Run in dev mode (frontend + Tauri Rust backend)
npm run tauri dev

# Build release NSIS installer
npm run tauri build
```

## License

GNU General Public License v3.0 — see [LICENSE](LICENSE).
