export type Protocol =
  | "ssh"
  | "sftp"
  | "ftp"
  | "rdp"
  | "vnc"
  | "telnet"
  | "serial"
  | "browser"
  | "local";

export interface HostGroup {
  id: string;
  name: string;
  color: string;
  createdAt: string;
}

export interface HostEntry {
  id: string;
  name: string;
  protocol: Protocol;
  hostname: string;
  port: number;
  username: string;
  groupId: string | null;
  tags: string[];
  tunnelId: string | null;
  notes: string;
  favorite: boolean;
  lastConnectedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateHostInput {
  name: string;
  protocol: Protocol;
  hostname: string;
  port: number;
  username: string;
  groupId: string | null;
  tags: string[];
  tunnelId: string | null;
  notes: string;
  favorite: boolean;
}

export interface TunnelProfile {
  id: string;
  name: string;
  mode: "tcp" | "udp" | "http" | "ssh" | "rdp";
  hostname: string;
  localPort: number;
  autoStart: boolean;
  notes: string;
  createdAt: string;
}

export interface CreateTunnelInput {
  name: string;
  mode: "tcp" | "udp" | "http" | "ssh" | "rdp";
  hostname: string;
  localPort: number;
  autoStart: boolean;
  notes: string;
}

export interface CloudflareStatus {
  cloudflaredFound: boolean;
  cloudflaredPath: string | null;
  cloudflaredVersion: string | null;
  warpFound: boolean;
  warpPath: string | null;
  warpConnected: boolean;
  warpStatusText: string;
}

export interface ShellOption {
  id: string;
  label: string;
  command: string;
}

export interface AppInfo {
  version: string;
  dataDir: string;
  dbPath: string;
  os: string;
  arch: string;
  availableShells: ShellOption[];
}

export type NavSection =
  | "hosts"
  | "tunnels"
  | "sftp"
  | "browser"
  | "x11"
  | "settings"
  | "terms";

export interface TerminalTab {
  id: string;
  title: string;
  kind: "local-pty" | "placeholder";
  shellCommand?: string;
  protocol: Protocol;
  subtitle?: string;
  host?: HostEntry;
}

export const DEFAULT_PORTS: Record<Protocol, number> = {
  ssh: 22,
  sftp: 22,
  ftp: 21,
  rdp: 3389,
  vnc: 5900,
  telnet: 23,
  serial: 0,
  browser: 443,
  local: 0,
};
