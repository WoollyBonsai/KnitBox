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

export type ThemeMode = "light" | "dark";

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
  useCloudflared: boolean;
  preroutedPort: boolean;
  hasPassword: boolean;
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
  useCloudflared: boolean;
  preroutedPort: boolean;
  password?: string;
  clearPassword?: boolean;
  notes: string;
  favorite: boolean;
}

export interface TunnelSessionInfo {
  sessionKey: string;
  localHost: string;
  localPort: number;
  hostname: string;
}

export interface KeychainItem {
  id: string;
  label: string;
  kind: "password" | "ssh_key" | "certificate";
  username: string;
  publicKey: string;
  fingerprint: string;
  notes: string;
  createdAt: string;
}

export interface CreateKeychainInput {
  label: string;
  kind: "password" | "ssh_key" | "certificate";
  username: string;
  publicKey: string;
  fingerprint: string;
  notes: string;
}

export interface PortForward {
  id: string;
  label: string;
  direction: "local" | "remote" | "dynamic";
  bindHost: string;
  bindPort: number;
  targetHost: string;
  targetPort: number;
  hostId: string | null;
  createdAt: string;
}

export interface CreatePortForwardInput {
  label: string;
  direction: "local" | "remote" | "dynamic";
  bindHost: string;
  bindPort: number;
  targetHost: string;
  targetPort: number;
  hostId: string | null;
}

export interface Snippet {
  id: string;
  name: string;
  command: string;
  tags: string[];
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSnippetInput {
  name: string;
  command: string;
  tags: string[];
  notes: string;
}

export interface KnownHost {
  id: string;
  hostname: string;
  port: number;
  keyType: string;
  fingerprint: string;
  addedAt: string;
}

export interface ConnectionLog {
  id: string;
  hostName: string;
  protocol: string;
  target: string;
  status: string;
  message: string;
  createdAt: string;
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
  schemaVersion: number;
  isMsix: boolean;
  os: string;
  arch: string;
  availableShells: ShellOption[];
}

export interface FsEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modified: number | null;
  permissions: string;
}

export interface LocalDirListing {
  cwd: string;
  entries: FsEntry[];
}

export interface SftpConnectResult {
  sessionId: string;
  cwd: string;
}

export interface SftpTransferProgress {
  transferId: string;
  fileName: string;
  bytesDone: number;
  totalBytes: number;
  done: boolean;
  error: string | null;
}

export type NavSection =
  | "hosts"
  | "keychain"
  | "port_forwarding"
  | "snippets"
  | "known_hosts"
  | "logs"
  | "browser"
  | "x11"
  | "terms"
  | "settings";

export interface SshConnectResult {
  sessionId: string;
  keyType: string;
  fingerprint: string;
}

export interface SerialPortInfoItem {
  portName: string;
  description: string;
}

export interface FtpConnectResult {
  sessionId: string;
  cwd: string;
}

export interface SessionTab {
  id: string;
  title: string;
  kind:
    | "local-pty"
    | "ssh"
    | "sftp"
    | "vnc"
    | "rdp"
    | "telnet"
    | "serial"
    | "ftp"
    | "browser"
    | "placeholder";
  shellCommand?: string;
  protocol: Protocol;
  subtitle?: string;
  hostId?: string;
  targetHost?: string;
  targetPort?: number;
  displayHostname?: string;
  displayPort?: number;
  username?: string;
  routedEndpoint?: string;
  tunnelSessionKey?: string;
  sftpInitialHostId?: string;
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
