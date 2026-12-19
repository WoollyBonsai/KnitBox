import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Folder,
  FolderPlus,
  File as FileIcon,
  RefreshCw,
  Trash2,
  ArrowUp,
} from "lucide-react";
import { api } from "../api";
import type { FsEntry } from "../types";
import { ProtocolIcon } from "./icons/BrandIcons";

interface FtpViewProps {
  hostId?: string;
  targetHost: string;
  targetPort: number;
  displayHostname: string;
  initialUsername: string;
  onPasswordSaved?: () => void;
}

export function FtpView({
  hostId,
  targetHost,
  targetPort,
  displayHostname,
  initialUsername,
  onPasswordSaved,
}: FtpViewProps) {
  const [localCwd, setLocalCwd] = useState("");
  const [localEntries, setLocalEntries] = useState<FsEntry[]>([]);
  const [remoteCwd, setRemoteCwd] = useState("/");
  const [remoteEntries, setRemoteEntries] = useState<FsEntry[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [username, setUsername] = useState(initialUsername || "anonymous");
  const [password, setPassword] = useState("");
  const [savePassword, setSavePassword] = useState(Boolean(hostId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLocal = useCallback(async (path?: string) => {
    const res = await api.localListDir(path);
    setLocalCwd(res.cwd);
    setLocalEntries(res.entries);
  }, []);

  const loadRemote = useCallback(async (sid: string, path: string) => {
    const [cwd, entries] = await api.ftpListDir(sid, path);
    setRemoteCwd(cwd);
    setRemoteEntries(entries);
  }, []);

  const connectFtp = useCallback(
    async (user?: string, pass?: string) => {
      setBusy(true);
      setError(null);
      try {
        if (sessionId) {
          await api.ftpClose(sessionId);
          setSessionId(null);
        }
        const res = await api.ftpConnect({
          hostId,
          host: targetHost,
          port: targetPort,
          username: (user ?? username).trim() || undefined,
          password: pass ?? (password || undefined),
        });
        if (hostId && savePassword && (pass ?? password)) {
          await api.saveHostPassword(hostId, pass ?? password);
          onPasswordSaved?.();
        }
        setSessionId(res.sessionId);
        await loadRemote(res.sessionId, res.cwd);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [
      sessionId,
      hostId,
      targetHost,
      targetPort,
      username,
      password,
      savePassword,
      loadRemote,
      onPasswordSaved,
    ],
  );

  useEffect(() => {
    void loadLocal();
    void connectFtp(initialUsername || "anonymous");
    return () => {
      if (sessionId) {
        void api.ftpClose(sessionId);
      }
    };
    // Connect once for target endpoint
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetHost, targetPort]);

  const parentLocal = () => {
    const trimmed = localCwd.replace(/[\\/]+$/, "");
    const idx = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
    if (idx > 0) void loadLocal(trimmed.slice(0, idx));
  };

  const parentRemote = () => {
    if (!sessionId || remoteCwd === "/") return;
    const parts = remoteCwd.replace(/\/+$/, "").split("/");
    parts.pop();
    const next = parts.join("/") || "/";
    void loadRemote(sessionId, next);
  };

  const joinLocal = (dir: string, name: string) =>
    dir.endsWith("\\") || dir.endsWith("/") ? `${dir}${name}` : `${dir}\\${name}`;

  const joinRemote = (dir: string, name: string) =>
    dir === "/" ? `/${name}` : `${dir.replace(/\/+$/, "")}/${name}`;

  return (
    <div className="flex h-full flex-col bg-[var(--t-canvas)] text-[var(--t-text)]">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--t-border)] bg-[var(--t-surface)] px-4 py-2 text-xs">
        <div className="flex items-center gap-2">
          <ProtocolIcon protocol="ftp" className="h-4 w-4" />
          <span className="font-semibold">
            FTP: {displayHostname}:{targetPort}
          </span>
          {sessionId && (
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-500">
              Connected
            </span>
          )}
        </div>
        {!sessionId && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void connectFtp();
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Username"
              className="w-28 rounded-md border border-[var(--t-border)] bg-[var(--t-input-bg)] px-2 py-1 text-xs outline-none"
            />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password"
              className="w-28 rounded-md border border-[var(--t-border)] bg-[var(--t-input-bg)] px-2 py-1 text-xs outline-none"
            />
            {hostId && (
              <label className="flex items-center gap-1 text-[11px] text-[var(--t-text-secondary)]">
                <input
                  type="checkbox"
                  checked={savePassword}
                  onChange={(e) => setSavePassword(e.target.checked)}
                />
                Save
              </label>
            )}
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-[var(--t-accent)] px-3 py-1 font-semibold text-white hover:bg-[var(--t-accent-hover)]"
            >
              {busy ? "Connecting…" : "Connect"}
            </button>
          </form>
        )}
      </div>

      {error && (
        <div className="border-b border-[var(--t-danger)]/30 bg-[var(--t-danger)]/10 px-4 py-1.5 text-xs text-[var(--t-danger)]">
          {error.replace(/^AUTH_REQUIRED:\s*/, "")}
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-2 divide-x divide-[var(--t-border)]">
        {/* Local Pane */}
        <div className="flex min-h-0 flex-col">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--t-border)] bg-[var(--t-surface-elevated)] px-3 py-2 text-xs">
            <span className="truncate font-mono font-semibold">Local: {localCwd}</span>
            <div className="flex items-center gap-1">
              <button type="button" onClick={parentLocal} className="rounded p-1 hover:bg-[var(--t-hover)]">
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button type="button" onClick={() => void loadLocal(localCwd)} className="rounded p-1 hover:bg-[var(--t-hover)]">
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-[var(--t-border)]/50">
            {localEntries.map((entry) => (
              <div
                key={entry.path}
                onDoubleClick={() => {
                  if (entry.isDir) void loadLocal(entry.path);
                }}
                className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs hover:bg-[var(--t-hover)]"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {entry.isDir ? (
                    <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--t-accent)]" />
                  ) : (
                    <FileIcon className="h-3.5 w-3.5 shrink-0 text-[var(--t-text-muted)]" />
                  )}
                  <span className="truncate">{entry.name}</span>
                </div>
                {!entry.isDir && sessionId && (
                  <button
                    type="button"
                    title="Upload to FTP"
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await api.ftpUpload(
                          sessionId,
                          entry.path,
                          joinRemote(remoteCwd, entry.name),
                        );
                        await loadRemote(sessionId, remoteCwd);
                      } catch (err) {
                        setError(String(err));
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded border border-[var(--t-border)] px-1.5 py-0.5 text-[11px] hover:border-[var(--t-accent)]"
                  >
                    Upload <ArrowRight className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Remote FTP Pane */}
        <div className="flex min-h-0 flex-col">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--t-border)] bg-[var(--t-surface-elevated)] px-3 py-2 text-xs">
            <span className="truncate font-mono font-semibold">Remote: {remoteCwd}</span>
            <div className="flex items-center gap-1">
              <button type="button" onClick={parentRemote} disabled={!sessionId} className="rounded p-1 hover:bg-[var(--t-hover)] disabled:opacity-40">
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={!sessionId}
                onClick={async () => {
                  const name = window.prompt("New remote folder name:");
                  if (name && sessionId) {
                    await api.ftpMkdir(sessionId, joinRemote(remoteCwd, name.trim()));
                    await loadRemote(sessionId, remoteCwd);
                  }
                }}
                className="rounded p-1 hover:bg-[var(--t-hover)] disabled:opacity-40"
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={!sessionId}
                onClick={() => sessionId && void loadRemote(sessionId, remoteCwd)}
                className="rounded p-1 hover:bg-[var(--t-hover)] disabled:opacity-40"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-[var(--t-border)]/50">
            {remoteEntries.map((entry) => (
              <div
                key={entry.path}
                onDoubleClick={() => {
                  if (entry.isDir && sessionId) void loadRemote(sessionId, entry.path);
                }}
                className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs hover:bg-[var(--t-hover)]"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {entry.isDir ? (
                    <Folder className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  ) : (
                    <FileIcon className="h-3.5 w-3.5 shrink-0 text-[var(--t-text-muted)]" />
                  )}
                  <span className="truncate">{entry.name}</span>
                </div>
                <div className="flex items-center gap-1">
                  {!entry.isDir && sessionId && (
                    <button
                      type="button"
                      title="Download to local folder"
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await api.ftpDownload(
                            sessionId,
                            entry.path,
                            joinLocal(localCwd, entry.name),
                          );
                          await loadLocal(localCwd);
                        } catch (err) {
                          setError(String(err));
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded border border-[var(--t-border)] px-1.5 py-0.5 text-[11px] hover:border-[var(--t-accent)]"
                    >
                      <ArrowLeft className="h-3 w-3" /> Download
                    </button>
                  )}
                  {sessionId && (
                    <button
                      type="button"
                      title="Delete"
                      onClick={async () => {
                        await api.ftpDelete(sessionId, entry.path, entry.isDir);
                        await loadRemote(sessionId, remoteCwd);
                      }}
                      className="rounded p-1 text-[var(--t-text-muted)] hover:text-[var(--t-danger)]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
