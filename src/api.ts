import { Channel, invoke } from "@tauri-apps/api/core";
import type {
  AppInfo,
  CloudflareStatus,
  ConnectionLog,
  CreateHostInput,
  CreateKeychainInput,
  CreatePortForwardInput,
  CreateSnippetInput,
  FsEntry,
  FtpConnectResult,
  HostEntry,
  HostGroup,
  KeychainItem,
  KnownHost,
  LocalDirListing,
  PortForward,
  SerialPortInfoItem,
  SftpConnectResult,
  Snippet,
  SshConnectResult,
  TunnelSessionInfo,
} from "./types";

export const api = {
  getAppInfo: () => invoke<AppInfo>("get_app_info"),
  listGroups: () => invoke<HostGroup[]>("list_groups"),
  createGroup: (name: string, color: string) =>
    invoke<HostGroup>("create_group", { name, color }),
  listHosts: () => invoke<HostEntry[]>("list_hosts"),
  createHost: (input: CreateHostInput) =>
    invoke<HostEntry>("create_host", { input }),
  updateHost: (id: string, input: CreateHostInput) =>
    invoke<HostEntry>("update_host", { id, input }),
  saveHostPassword: (id: string, password: string) =>
    invoke<void>("save_host_password", { id, password }),
  deleteHost: (id: string) => invoke<void>("delete_host", { id }),
  startCloudflaredTunnel: (
    sessionKey: string,
    hostname: string,
    protocol: string,
    customPort: number | null,
  ) =>
    invoke<TunnelSessionInfo>("start_cloudflared_tunnel", {
      sessionKey,
      hostname,
      protocol,
      customPort,
    }),
  stopCloudflaredTunnel: (sessionKey: string) =>
    invoke<void>("stop_cloudflared_tunnel", { sessionKey }),
  prepareForUpdate: () => invoke<void>("prepare_for_update"),
  connectSsh: (params: {
    hostId?: string;
    tunnelSessionKey?: string;
    host: string;
    port: number;
    displayHostname: string;
    displayPort?: number;
    username: string;
    password?: string;
    privateKeyPath?: string;
    passphrase?: string;
    cols: number;
    rows: number;
  }) => invoke<SshConnectResult>("connect_ssh", params),
  writeSsh: (sessionId: string, data: string) =>
    invoke<void>("write_ssh", { sessionId, data }),
  connectVnc: (params: {
    hostId?: string;
    tunnelSessionKey?: string;
    host: string;
    port: number;
    username?: string;
    password?: string;
    onFrame: Channel<ArrayBuffer>;
  }) => invoke<string>("connect_vnc", params),
  vncKey: (sessionId: string, keycode: number, down: boolean) =>
    invoke<void>("vnc_key", { sessionId, keycode, down }),
  vncPointer: (sessionId: string, x: number, y: number, buttons: number) =>
    invoke<void>("vnc_pointer", { sessionId, x, y, buttons }),
  vncRefresh: (sessionId: string) => invoke<void>("vnc_refresh", { sessionId }),
  vncClipboard: (sessionId: string, text: string) =>
    invoke<void>("vnc_clipboard", { sessionId, text }),
  closeVnc: (sessionId: string) => invoke<void>("close_vnc", { sessionId }),
  setVncInputLock: (locked: boolean) =>
    invoke<void>("set_vnc_input_lock", { locked }),
  resizeSsh: (sessionId: string, cols: number, rows: number) =>
    invoke<void>("resize_ssh", { sessionId, cols, rows }),
  closeSsh: (sessionId: string) => invoke<void>("close_ssh", { sessionId }),
  localListDir: (path?: string) =>
    invoke<LocalDirListing>("local_list_dir", { path }),
  localMkdir: (path: string) => invoke<void>("local_mkdir", { path }),
  localDelete: (path: string, isDir: boolean) =>
    invoke<void>("local_delete", { path, isDir }),
  sftpConnect: (params: {
    hostId?: string;
    host: string;
    port: number;
    username: string;
    password?: string;
    privateKeyPath?: string;
    passphrase?: string;
  }) => invoke<SftpConnectResult>("sftp_connect", params),
  sftpListDir: (sessionId: string, path: string) =>
    invoke<LocalDirListing>("sftp_list_dir", { sessionId, path }),
  sftpMkdir: (sessionId: string, path: string) =>
    invoke<void>("sftp_mkdir", { sessionId, path }),
  sftpDelete: (sessionId: string, path: string, isDir: boolean) =>
    invoke<void>("sftp_delete", { sessionId, path, isDir }),
  sftpUpload: (params: {
    sessionId: string;
    localPath: string;
    remotePath: string;
    transferId: string;
  }) => invoke<void>("sftp_upload", params),
  sftpDownload: (params: {
    sessionId: string;
    remotePath: string;
    localPath: string;
    transferId: string;
  }) => invoke<void>("sftp_download", params),
  sftpTransferBetween: (params: {
    srcSessionId: string;
    srcPath: string;
    dstSessionId: string;
    dstPath: string;
    transferId: string;
  }) => invoke<void>("sftp_transfer_between", params),
  sftpClose: (sessionId: string) => invoke<void>("sftp_close", { sessionId }),
  listLocalSshKeys: () => invoke<string[]>("list_local_ssh_keys"),
  listKeychain: () => invoke<KeychainItem[]>("list_keychain"),
  createKeychainItem: (input: CreateKeychainInput) =>
    invoke<KeychainItem>("create_keychain_item", { input }),
  deleteKeychainItem: (id: string) =>
    invoke<void>("delete_keychain_item", { id }),
  listPortForwards: () => invoke<PortForward[]>("list_port_forwards"),
  createPortForward: (input: CreatePortForwardInput) =>
    invoke<PortForward>("create_port_forward", { input }),
  deletePortForward: (id: string) =>
    invoke<void>("delete_port_forward", { id }),
  listSnippets: () => invoke<Snippet[]>("list_snippets"),
  createSnippet: (input: CreateSnippetInput) =>
    invoke<Snippet>("create_snippet", { input }),
  deleteSnippet: (id: string) => invoke<void>("delete_snippet", { id }),
  listKnownHosts: () => invoke<KnownHost[]>("list_known_hosts"),
  deleteKnownHost: (id: string) => invoke<void>("delete_known_host", { id }),
  listLogs: () => invoke<ConnectionLog[]>("list_logs"),
  appendLog: (
    hostName: string,
    protocol: string,
    target: string,
    status: string,
    message: string,
  ) =>
    invoke<ConnectionLog>("append_log", {
      hostName,
      protocol,
      target,
      status,
      message,
    }),
  clearLogs: () => invoke<void>("clear_logs"),
  getSettings: () => invoke<Record<string, string>>("get_settings"),
  setSetting: (key: string, value: string) =>
    invoke<void>("set_setting", { key, value }),
  getCloudflareStatus: () => invoke<CloudflareStatus>("get_cloudflare_status"),
  toggleWarp: (connect: boolean) =>
    invoke<CloudflareStatus>("toggle_warp", { connect }),
  spawnLocalPty: (shellCommand: string, cols: number, rows: number) =>
    invoke<string>("spawn_local_pty", { shellCommand, cols, rows }),
  writePty: (sessionId: string, data: string) =>
    invoke<void>("write_pty", { sessionId, data }),
  resizePty: (sessionId: string, cols: number, rows: number) =>
    invoke<void>("resize_pty", { sessionId, cols, rows }),
  closePty: (sessionId: string) => invoke<void>("close_pty", { sessionId }),
  launchRdpSession: (params: {
    hostId?: string;
    host: string;
    port: number;
    username?: string;
    password?: string;
    width?: number;
    height?: number;
    fullscreen: boolean;
    admin: boolean;
    multimon: boolean;
  }) => invoke<string>("launch_rdp_session", params),
  telnetConnect: (
    host: string,
    port: number,
    onData: Channel<ArrayBuffer>,
  ) => invoke<string>("telnet_connect", { host, port, onData }),
  telnetWrite: (sessionId: string, data: string) =>
    invoke<void>("telnet_write", { sessionId, data }),
  telnetClose: (sessionId: string) => invoke<void>("telnet_close", { sessionId }),
  listSerialPorts: () => invoke<SerialPortInfoItem[]>("list_serial_ports"),
  serialConnect: (
    portName: string,
    baudRate: number,
    onData: Channel<ArrayBuffer>,
  ) => invoke<string>("serial_connect", { portName, baudRate, onData }),
  serialWrite: (sessionId: string, data: string) =>
    invoke<void>("serial_write", { sessionId, data }),
  serialClose: (sessionId: string) => invoke<void>("serial_close", { sessionId }),
  ftpConnect: (params: {
    hostId?: string;
    host: string;
    port: number;
    username?: string;
    password?: string;
  }) => invoke<FtpConnectResult>("ftp_connect", params),
  ftpListDir: (sessionId: string, path: string) =>
    invoke<[string, FsEntry[]]>("ftp_list_dir", { sessionId, path }),
  ftpMkdir: (sessionId: string, path: string) =>
    invoke<void>("ftp_mkdir", { sessionId, path }),
  ftpDelete: (sessionId: string, path: string, isDir: boolean) =>
    invoke<void>("ftp_delete", { sessionId, path, isDir }),
  ftpDownload: (sessionId: string, remotePath: string, localPath: string) =>
    invoke<number>("ftp_download", { sessionId, remotePath, localPath }),
  ftpUpload: (sessionId: string, localPath: string, remotePath: string) =>
    invoke<number>("ftp_upload", { sessionId, localPath, remotePath }),
  ftpClose: (sessionId: string) => invoke<void>("ftp_close", { sessionId }),
  openBrowserWindow: (url: string, title?: string) =>
    invoke<void>("open_browser_window", { url, title }),
};
