import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  File,
  Folder,
  FolderPlus,
  HardDrive,
  Lock,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { api } from "../api";
import type { FsEntry, HostEntry, SftpTransferProgress } from "../types";
import { CloudflareIcon, ProtocolIcon } from "./icons/BrandIcons";
import { HoldToConfirmButton, ProgressButton } from "./motion/primitives";

interface SftpViewProps {
  hosts: HostEntry[];
  initialRightHostId?: string;
}

interface PaneState {
  mode: "local" | "remote";
  selectedHostId: string;
  sessionId: string | null;
  tunnelKey: string | null;
  cwd: string;
  entries: FsEntry[];
  loading: boolean;
  needsAuth: boolean;
  authUser: string;
  authPassword: string;
  savePassword: boolean;
  error: string | null;
}

const INITIAL_PANE = (mode: "local" | "remote", hostId = ""): PaneState => ({
  mode,
  selectedHostId: hostId,
  sessionId: null,
  tunnelKey: null,
  cwd: "",
  entries: [],
  loading: false,
  needsAuth: false,
  authUser: "",
  authPassword: "",
  savePassword: true,
  error: null,
});

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function parentLocalPath(cwd: string): string {
  const clean = cwd.replace(/[\\/]+$/, "");
  const idx = Math.max(clean.lastIndexOf("\\"), clean.lastIndexOf("/"));
  if (idx <= 0) return cwd;
  const parent = clean.slice(0, idx);
  return parent.endsWith(":") ? `${parent}\\` : parent;
}

function parentRemotePath(cwd: string): string {
  if (!cwd || cwd === "/") return "/";
  const clean = cwd.replace(/\/+$/, "");
  const idx = clean.lastIndexOf("/");
  if (idx <= 0) return "/";
  return clean.slice(0, idx);
}

function joinLocal(cwd: string, name: string): string {
  const sep = cwd.includes("\\") ? "\\" : "/";
  return cwd.endsWith(sep) ? `${cwd}${name}` : `${cwd}${sep}${name}`;
}

function joinRemote(cwd: string, name: string): string {
  return cwd === "/" ? `/${name}` : `${cwd.replace(/\/+$/, "")}/${name}`;
}

export function SftpView({ hosts, initialRightHostId }: SftpViewProps) {
  const sshHosts = useMemo(
    () => hosts.filter((h) => h.protocol === "ssh" || h.protocol === "sftp"),
    [hosts],
  );

  const [left, setLeft] = useState<PaneState>(() => INITIAL_PANE("local"));
  const [right, setRight] = useState<PaneState>(() =>
    INITIAL_PANE("remote", initialRightHostId ?? sshHosts[0]?.id ?? ""),
  );
  const [transfer, setTransfer] = useState<SftpTransferProgress | null>(null);
  const [transferBusy, setTransferBusy] = useState(false);

  const activeSessionsRef = useRef<{ leftSid: string | null; rightSid: string | null; leftTk: string | null; rightTk: string | null }>({
    leftSid: null,
    rightSid: null,
    leftTk: null,
    rightTk: null,
  });

  useEffect(() => {
    activeSessionsRef.current = {
      leftSid: left.sessionId,
      rightSid: right.sessionId,
      leftTk: left.tunnelKey,
      rightTk: right.tunnelKey,
    };
  }, [left.sessionId, right.sessionId, left.tunnelKey, right.tunnelKey]);

  useEffect(() => {
    return () => {
      const s = activeSessionsRef.current;
      if (s.leftSid) void api.sftpClose(s.leftSid);
      if (s.rightSid) void api.sftpClose(s.rightSid);
      if (s.leftTk) void api.stopCloudflaredTunnel(s.leftTk);
      if (s.rightTk) void api.stopCloudflaredTunnel(s.rightTk);
    };
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    void listen<SftpTransferProgress>("sftp-transfer-progress", (ev) => {
      setTransfer(ev.payload);
      if (ev.payload.done) {
        window.setTimeout(() => {
          setTransfer((cur) => (cur?.transferId === ev.payload.transferId ? null : cur));
        }, 2200);
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, []);

  const loadLocal = useCallback(async (side: "left" | "right", path?: string) => {
    const setter = side === "left" ? setLeft : setRight;
    setter((p) => ({ ...p, loading: true, error: null, needsAuth: false }));
    try {
      const res = await api.localListDir(path);
      setter((p) => ({
        ...p,
        mode: "local",
        cwd: res.cwd,
        entries: res.entries,
        loading: false,
      }));
    } catch (err) {
      setter((p) => ({
        ...p,
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  }, []);

  const connectRemote = useCallback(
    async (
      side: "left" | "right",
      hostId: string,
      overrideUser?: string,
      overridePassword?: string,
      savePw?: boolean,
    ) => {
      const setter = side === "left" ? setLeft : setRight;
      const curState = side === "left" ? left : right;
      const host = sshHosts.find((h) => h.id === hostId);
      if (!host) return;

      if (curState.sessionId) void api.sftpClose(curState.sessionId);
      if (curState.tunnelKey) void api.stopCloudflaredTunnel(curState.tunnelKey);

      const user = (overrideUser ?? host.username).trim();
      if (!user) {
        setter((p) => ({
          ...p,
          mode: "remote",
          selectedHostId: hostId,
          sessionId: null,
          tunnelKey: null,
          needsAuth: true,
          authUser: "",
          entries: [],
          loading: false,
          error: null,
        }));
        return;
      }

      setter((p) => ({
        ...p,
        mode: "remote",
        selectedHostId: hostId,
        sessionId: null,
        tunnelKey: null,
        loading: true,
        needsAuth: false,
        authUser: user,
        error: null,
      }));

      let dialHost = host.hostname;
      let dialPort = host.port || 22;
      let tunnelKey: string | null = null;

      try {
        if (host.useCloudflared) {
          tunnelKey = `sftp-${side}-${crypto.randomUUID()}`;
          const customPort = !host.preroutedPort && host.port > 0 ? host.port : null;
          const info = await api.startCloudflaredTunnel(
            tunnelKey,
            host.hostname,
            "sftp",
            customPort,
          );
          dialHost = info.localHost;
          dialPort = info.localPort;
        }

        const conn = await api.sftpConnect({
          hostId: host.id,
          host: dialHost,
          port: dialPort,
          username: user,
          password: overridePassword,
        });

        if (savePw && overridePassword) {
          await api.saveHostPassword(host.id, overridePassword);
        }

        const listing = await api.sftpListDir(conn.sessionId, conn.cwd);
        setter((p) => ({
          ...p,
          sessionId: conn.sessionId,
          tunnelKey,
          cwd: listing.cwd,
          entries: listing.entries,
          loading: false,
          needsAuth: false,
          authPassword: "",
        }));
      } catch (err) {
        if (tunnelKey) void api.stopCloudflaredTunnel(tunnelKey);
        const msg = err instanceof Error ? err.message : String(err);
        const isAuth = msg.startsWith("AUTH_REQUIRED:");
        setter((p) => ({
          ...p,
          sessionId: null,
          tunnelKey: null,
          loading: false,
          needsAuth: isAuth,
          error: isAuth && !overridePassword ? null : msg.replace(/^AUTH_REQUIRED:\s*/, ""),
        }));
      }
    },
    [sshHosts, left, right],
  );

  const listRemote = useCallback(
    async (side: "left" | "right", sessionId: string, path: string) => {
      const setter = side === "left" ? setLeft : setRight;
      setter((p) => ({ ...p, loading: true, error: null }));
      try {
        const res = await api.sftpListDir(sessionId, path);
        setter((p) => ({ ...p, cwd: res.cwd, entries: res.entries, loading: false }));
      } catch (err) {
        setter((p) => ({
          ...p,
          loading: false,
          error: err instanceof Error ? err.message : String(err),
        }));
      }
    },
    [],
  );

  // Initial load on mount
  useEffect(() => {
    void loadLocal("left");
    if (initialRightHostId) {
      void connectRemote("right", initialRightHostId);
    } else if (sshHosts[0]) {
      void connectRemote("right", sshHosts[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refreshPane = (side: "left" | "right") => {
    const p = side === "left" ? left : right;
    if (p.mode === "local") {
      void loadLocal(side, p.cwd || undefined);
    } else if (p.sessionId) {
      void listRemote(side, p.sessionId, p.cwd || ".");
    } else if (p.selectedHostId) {
      void connectRemote(side, p.selectedHostId);
    }
  };

  const transferEntry = async (from: "left" | "right", entry: FsEntry) => {
    if (entry.isDir || transferBusy) return;
    const src = from === "left" ? left : right;
    const dst = from === "left" ? right : left;
    const dstSide = from === "left" ? "right" : "left";

    if (dst.mode === "remote" && !dst.sessionId) return;
    if (src.mode === "remote" && !src.sessionId) return;

    const transferId = crypto.randomUUID();
    setTransferBusy(true);
    try {
      if (src.mode === "local" && dst.mode === "remote" && dst.sessionId) {
        await api.sftpUpload({
          sessionId: dst.sessionId,
          localPath: entry.path,
          remotePath: joinRemote(dst.cwd, entry.name),
          transferId,
        });
      } else if (src.mode === "remote" && src.sessionId && dst.mode === "local") {
        await api.sftpDownload({
          sessionId: src.sessionId,
          remotePath: entry.path,
          localPath: joinLocal(dst.cwd, entry.name),
          transferId,
        });
      } else if (
        src.mode === "remote" &&
        src.sessionId &&
        dst.mode === "remote" &&
        dst.sessionId
      ) {
        await api.sftpTransferBetween({
          srcSessionId: src.sessionId,
          srcPath: entry.path,
          dstSessionId: dst.sessionId,
          dstPath: joinRemote(dst.cwd, entry.name),
          transferId,
        });
      }
      refreshPane(dstSide);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      (dstSide === "left" ? setLeft : setRight)((p) => ({ ...p, error: msg }));
    } finally {
      setTransferBusy(false);
    }
  };

  const renderPane = (side: "left" | "right") => {
    const pane = side === "left" ? left : right;
    const setter = side === "left" ? setLeft : setRight;
    const oppositeReady =
      side === "left"
        ? right.mode === "local" || Boolean(right.sessionId)
        : left.mode === "local" || Boolean(left.sessionId);

    const handleSourceChange = (val: string) => {
      if (val === "__local__") {
        if (pane.sessionId) void api.sftpClose(pane.sessionId);
        if (pane.tunnelKey) void api.stopCloudflaredTunnel(pane.tunnelKey);
        setter((p) => ({ ...p, sessionId: null, tunnelKey: null, selectedHostId: "" }));
        void loadLocal(side);
      } else if (val) {
        void connectRemote(side, val);
      }
    };

    return (
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-[var(--t-border)] bg-[var(--t-surface)] shadow-xs">
        {/* Pane Header: Source Switcher (Local OR any SSH host for cross-server!) */}
        <div className="flex items-center gap-2 border-b border-[var(--t-border)] bg-[var(--t-surface-elevated)] px-3 py-2.5">
          {pane.mode === "local" ? (
            <HardDrive className="h-4 w-4 shrink-0 text-[var(--t-accent)]" />
          ) : (
            <ProtocolIcon protocol="sftp" className="h-4 w-4 shrink-0" />
          )}

          <select
            value={pane.mode === "local" ? "__local__" : pane.selectedHostId}
            onChange={(e) => handleSourceChange(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-[var(--t-border)] bg-[var(--t-surface)] px-2.5 py-1.5 text-[13px] font-semibold text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
          >
            <option value="__local__">Local Computer</option>
            {sshHosts.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name} ({h.username ? `${h.username}@` : ""}
                {h.hostname})
              </option>
            ))}
          </select>

          <button
            type="button"
            title="Up one folder"
            onClick={() => {
              if (pane.mode === "local") {
                void loadLocal(side, parentLocalPath(pane.cwd));
              } else if (pane.sessionId) {
                void listRemote(side, pane.sessionId, parentRemotePath(pane.cwd));
              }
            }}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--t-border)] bg-[var(--t-surface)] text-[var(--t-text-secondary)] hover:bg-[var(--t-hover)]"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            title="New folder"
            onClick={async () => {
              const name = window.prompt("New folder name");
              if (!name?.trim()) return;
              if (pane.mode === "local") {
                await api.localMkdir(joinLocal(pane.cwd, name.trim()));
              } else if (pane.sessionId) {
                await api.sftpMkdir(pane.sessionId, joinRemote(pane.cwd, name.trim()));
              }
              refreshPane(side);
            }}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--t-border)] bg-[var(--t-surface)] text-[var(--t-text-secondary)] hover:bg-[var(--t-hover)]"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            title="Refresh"
            onClick={() => refreshPane(side)}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--t-border)] bg-[var(--t-surface)] text-[var(--t-text-secondary)] hover:bg-[var(--t-hover)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${pane.loading ? "animate-spin" : ""}`} />
          </button>
        </div>

        {/* Path Bar */}
        <div className="flex items-center gap-2 border-b border-[var(--t-border)] bg-[var(--t-input-bg)] px-3 py-1.5 font-mono text-xs text-[var(--t-text-secondary)]">
          {pane.tunnelKey && <CloudflareIcon className="h-3.5 w-3.5 shrink-0" />}
          <span className="truncate">{pane.cwd || "—"}</span>
        </div>

        {pane.error && (
          <div className="border-b border-[var(--t-danger)]/30 bg-[var(--t-danger)]/10 px-3 py-2 text-xs text-[var(--t-danger)]">
            {pane.error}
          </div>
        )}

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {pane.mode === "remote" && sshHosts.length === 0 ? (
            <div className="flex h-full items-center justify-center p-6 text-center text-xs text-[var(--t-text-muted)]">
              Add an SSH host in Vault to browse files over SFTP.
            </div>
          ) : pane.needsAuth ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void connectRemote(
                  side,
                  pane.selectedHostId,
                  pane.authUser,
                  pane.authPassword,
                  pane.savePassword,
                );
              }}
              className="mx-auto mt-10 max-w-xs space-y-3 rounded-xl border border-[var(--t-border)] bg-[var(--t-surface-elevated)] p-4 text-xs"
            >
              <div className="flex items-center gap-2 font-semibold text-[var(--t-text)]">
                <Lock className="h-4 w-4 text-[var(--t-accent)]" />
                <span>Authenticate SFTP</span>
              </div>
              <input
                value={pane.authUser}
                onChange={(e) => setter((p) => ({ ...p, authUser: e.target.value }))}
                placeholder="Username"
                className="w-full rounded-lg border border-[var(--t-border)] bg-[var(--t-surface)] px-3 py-2 text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
              />
              <input
                type="password"
                value={pane.authPassword}
                onChange={(e) => setter((p) => ({ ...p, authPassword: e.target.value }))}
                placeholder="Password (optional if key auth)"
                className="w-full rounded-lg border border-[var(--t-border)] bg-[var(--t-surface)] px-3 py-2 text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
              />
              <label className="flex items-center gap-2 text-[var(--t-text-secondary)]">
                <input
                  type="checkbox"
                  checked={pane.savePassword}
                  onChange={(e) => setter((p) => ({ ...p, savePassword: e.target.checked }))}
                  className="accent-[var(--t-accent)]"
                />
                <span>Save password (DPAPI)</span>
              </label>
              <ProgressButton
                type="submit"
                status={pane.loading ? "loading" : "idle"}
                idleLabel="Connect SFTP"
                loadingLabel="Connecting..."
                className="w-full rounded-lg bg-[var(--t-accent)] py-2 text-xs font-semibold text-white hover:bg-[var(--t-accent-hover)]"
              />
            </form>
          ) : (
            <div className="divide-y divide-[var(--t-border)]/60">
              {pane.entries.map((entry) => (
                <div
                  key={entry.path}
                  onDoubleClick={() => {
                    if (!entry.isDir) return;
                    if (pane.mode === "local") {
                      void loadLocal(side, entry.path);
                    } else if (pane.sessionId) {
                      void listRemote(side, pane.sessionId, entry.path);
                    }
                  }}
                  className="group flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-[13px] hover:bg-[var(--t-hover)]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {entry.isDir ? (
                      <Folder className="h-4 w-4 shrink-0 text-[#1085ee]" />
                    ) : (
                      <File className="h-4 w-4 shrink-0 text-[var(--t-text-muted)]" />
                    )}
                    <span className="truncate font-medium text-[var(--t-text)]">
                      {entry.name}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono text-[11px] text-[var(--t-text-muted)]">
                      {entry.isDir ? "DIR" : formatBytes(entry.size)}
                    </span>

                    {!entry.isDir && oppositeReady && (
                      <button
                        type="button"
                        disabled={transferBusy}
                        title={side === "left" ? "Send to right pane" : "Send to left pane"}
                        onClick={(e) => {
                          e.stopPropagation();
                          void transferEntry(side, entry);
                        }}
                        className="inline-flex items-center gap-1 rounded-md bg-[var(--t-accent)] px-2 py-1 text-[11px] font-semibold text-white opacity-90 transition hover:bg-[var(--t-accent-hover)] group-hover:opacity-100 disabled:opacity-40"
                      >
                        {side === "left" ? (
                          <ArrowRight className="h-3 w-3" />
                        ) : (
                          <ArrowLeft className="h-3 w-3" />
                        )}
                      </button>
                    )}

                    <HoldToConfirmButton
                      onConfirm={async () => {
                        if (pane.mode === "local") {
                          await api.localDelete(entry.path, entry.isDir);
                        } else if (pane.sessionId) {
                          await api.sftpDelete(pane.sessionId, entry.path, entry.isDir);
                        }
                        refreshPane(side);
                      }}
                      className="rounded p-1 text-[var(--t-text-muted)] opacity-0 group-hover:opacity-100 hover:text-[var(--t-danger)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </HoldToConfirmButton>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  const pct =
    transfer && transfer.totalBytes > 0
      ? Math.min(100, Math.round((transfer.bytesDone / transfer.totalBytes) * 100))
      : 0;

  return (
    <div className="flex h-full w-full flex-col gap-3 bg-[var(--t-canvas)] p-3.5">
      {/* Split-Screen Dual Panes */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 md:grid-cols-2">
        {renderPane("left")}
        {renderPane("right")}
      </div>

      {/* Live Transfer Progress Strip */}
      {transfer && (
        <div className="flex items-center gap-3 rounded-xl border border-[var(--t-border)] bg-[var(--t-surface)] px-4 py-2.5 text-xs shadow-xs">
          <span className="truncate font-semibold text-[var(--t-text)]">
            {transfer.done ? "Transferred" : "Transferring"} {transfer.fileName}
          </span>
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--t-input-bg)]">
            <div
              className="h-full bg-[var(--t-accent)] transition-all duration-150"
              style={{ width: `${transfer.done ? 100 : pct}%` }}
            />
          </div>
          <span className="shrink-0 font-mono text-[11px] text-[var(--t-text-secondary)]">
            {formatBytes(transfer.bytesDone)} / {formatBytes(transfer.totalBytes)} ({transfer.done ? 100 : pct}%)
          </span>
        </div>
      )}
    </div>
  );
}
