import { invoke } from "@tauri-apps/api/core";
import type {
  AppInfo,
  CloudflareStatus,
  CreateHostInput,
  CreateTunnelInput,
  HostEntry,
  HostGroup,
  TunnelProfile,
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
  deleteHost: (id: string) => invoke<void>("delete_host", { id }),
  listTunnels: () => invoke<TunnelProfile[]>("list_tunnels"),
  createTunnel: (input: CreateTunnelInput) =>
    invoke<TunnelProfile>("create_tunnel", { input }),
  deleteTunnel: (id: string) => invoke<void>("delete_tunnel", { id }),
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
};
