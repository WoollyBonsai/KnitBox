import { useEffect, useMemo, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { listen } from "@tauri-apps/api/event";
import {
  Code2,
  CornerDownLeft,
  FolderSync,
  KeyRound,
  Lock,
  Play,
  Plus,
  RotateCw,
  Search,
  User,
  Wifi,
} from "lucide-react";
import { api } from "../api";
import { getTerminalTheme } from "../data/terminalThemes";
import type { CreateSnippetInput, Snippet } from "../types";
import { CloudflareIcon, ProtocolIcon } from "./icons/BrandIcons";
import { OriginMenu, ProgressButton } from "./motion/primitives";

interface SshViewProps {
  hostId?: string;
  tunnelSessionKey?: string;
  targetHost: string;
  targetPort: number;
  displayHostname: string;
  displayPort?: number;
  initialUsername: string;
  tunneled: boolean;
  active: boolean;
  terminalThemeId: string;
  snippets: Snippet[];
  onCreateSnippet: (input: CreateSnippetInput) => Promise<void>;
  onRestartTunnel?: () => Promise<{ host: string; port: number }>;
  onOpenSftp?: () => void;
  onPasswordSaved?: () => void;
  onAuthenticated?: (fingerprint: string) => void;
}

export function SshView({
  hostId,
  tunnelSessionKey,
  targetHost,
  targetPort,
  displayHostname,
  displayPort,
  initialUsername,
  tunneled,
  active,
  terminalThemeId,
  snippets,
  onCreateSnippet,
  onRestartTunnel,
  onOpenSftp,
  onPasswordSaved,
  onAuthenticated,
}: SshViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const sessionRef = useRef<string | null>(null);
  const disposedRef = useRef(false);
  const retryTimerRef = useRef<number | null>(null);
  const retryCountRef = useRef(0);
  const liveEndpointRef = useRef<{ host: string; port: number }>({
    host: targetHost,
    port: targetPort,
  });
  const credsRef = useRef<{
    authUser: string;
    authPassword?: string;
    authKeyPath?: string;
    authPassphrase?: string;
  }>({ authUser: initialUsername });

  const [phase, setPhase] = useState<
    "connecting" | "auth" | "connected" | "reconnecting" | "exited"
  >(initialUsername.trim() ? "connecting" : "auth");
  const [autoReconnect, setAutoReconnect] = useState(true);
  const autoReconnectRef = useRef(autoReconnect);
  autoReconnectRef.current = autoReconnect;
  const [retryStatus, setRetryStatus] = useState<string | null>(null);
  const [username, setUsername] = useState(initialUsername);
  const [password, setPassword] = useState("");
  const [savePassword, setSavePassword] = useState(Boolean(hostId));
  const [privateKeyPath, setPrivateKeyPath] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [localKeys, setLocalKeys] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [btnState, setBtnState] = useState<"idle" | "loading" | "done">("idle");

  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [snippetQuery, setSnippetQuery] = useState("");
  const [creatingSnippet, setCreatingSnippet] = useState(false);
  const [newSnippetName, setNewSnippetName] = useState("");
  const [newSnippetCmd, setNewSnippetCmd] = useState("");

  const preset = getTerminalTheme(terminalThemeId);

  const filteredSnippets = useMemo(() => {
    const q = snippetQuery.trim().toLowerCase();
    if (!q) return snippets;
    return snippets.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.command.toLowerCase().includes(q),
    );
  }, [snippets, snippetQuery]);

  useEffect(() => {
    void api.listLocalSshKeys().then(setLocalKeys).catch(() => {});
  }, []);

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = preset.palette;
    }
  }, [preset]);

  useEffect(() => {
    if (active && fitRef.current) {
      requestAnimationFrame(() => {
        try {
          fitRef.current?.fit();
          if (sessionRef.current && termRef.current) {
            void api.resizeSsh(
              sessionRef.current,
              termRef.current.cols,
              termRef.current.rows,
            );
          }
        } catch {
          // ignore
        }
      });
    }
  }, [active, phase]);

  const sendSnippet = async (command: string, execute: boolean) => {
    if (!sessionRef.current) return;
    const payload = execute ? `${command}\r` : command;
    await api.writeSsh(sessionRef.current, payload);
    setSnippetsOpen(false);
    setSnippetQuery("");
    termRef.current?.focus();
  };

  const handleSaveInlineSnippet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSnippetName.trim() || !newSnippetCmd.trim()) return;
    await onCreateSnippet({
      name: newSnippetName.trim(),
      command: newSnippetCmd.trim(),
      tags: [],
      notes: "",
    });
    setNewSnippetName("");
    setNewSnippetCmd("");
    setCreatingSnippet(false);
  };

  const startTerminal = async (
    authUser: string,
    authPassword?: string,
    authKeyPath?: string,
    authPassphrase?: string,
    shouldSavePassword?: boolean,
    isRetry = false,
  ) => {
    setError(null);
    setBtnState("loading");
    credsRef.current = { authUser, authPassword, authKeyPath, authPassphrase };
    if (!isRetry && phase !== "auth") setPhase("connecting");

    try {
      if (isRetry && tunneled && onRestartTunnel) {
        const restarted = await onRestartTunnel();
        liveEndpointRef.current = restarted;
      }

      const cols = termRef.current?.cols || 100;
      const rows = termRef.current?.rows || 30;
      const res = await api.connectSsh({
        hostId,
        tunnelSessionKey,
        host: liveEndpointRef.current.host,
        port: liveEndpointRef.current.port,
        displayHostname,
        displayPort,
        username: authUser.trim(),
        password: authPassword,
        privateKeyPath: authKeyPath,
        passphrase: authPassphrase,
        cols,
        rows,
      });

      if (disposedRef.current) {
        await api.closeSsh(res.sessionId);
        return;
      }

      if (shouldSavePassword && hostId && authPassword) {
        await api.saveHostPassword(hostId, authPassword);
        onPasswordSaved?.();
      }

      sessionRef.current = res.sessionId;
      retryCountRef.current = 0;
      setRetryStatus(null);
      setBtnState("done");
      setPhase("connected");
      if (isRetry) {
        termRef.current?.writeln("\r\n\x1b[32m[Mosh resilience: connection restored]\x1b[0m");
      }
      onAuthenticated?.(res.fingerprint);

      requestAnimationFrame(() => {
        try {
          fitRef.current?.fit();
          if (termRef.current && sessionRef.current) {
            void api.resizeSsh(
              sessionRef.current,
              termRef.current.cols,
              termRef.current.rows,
            );
            termRef.current.focus();
          }
        } catch {
          // ignore
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setBtnState("idle");
      if (isRetry && autoReconnectRef.current && retryCountRef.current < 10 && !msg.startsWith("AUTH_REQUIRED:")) {
        scheduleAutoReconnect(msg);
        return;
      }
      if (msg.startsWith("AUTH_REQUIRED:")) {
        const clean = msg.replace(/^AUTH_REQUIRED:\s*/, "");
        setError(authPassword || authKeyPath ? clean : null);
        setPhase("auth");
      } else {
        setError(msg);
        setPhase("auth");
      }
    }
  };

  const scheduleAutoReconnect = (reason?: string) => {
    if (disposedRef.current) return;
    if (!autoReconnectRef.current || retryCountRef.current >= 10) {
      setPhase("exited");
      return;
    }
    retryCountRef.current += 1;
    const attempt = retryCountRef.current;
    const delaySec = Math.min(12, Math.round(1.5 * Math.pow(1.45, attempt - 1)));
    setPhase("reconnecting");
    setRetryStatus(`Reconnecting #${attempt} in ${delaySec}s`);
    if (attempt === 1) {
      termRef.current?.writeln(
        `\r\n\x1b[33m[Network interruption detected${reason ? `: ${reason}` : ""} — Mosh auto-reconnect active]\x1b[0m`,
      );
    }
    if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
    retryTimerRef.current = window.setTimeout(() => {
      if (disposedRef.current) return;
      const c = credsRef.current;
      void startTerminal(c.authUser, c.authPassword, c.authKeyPath, c.authPassphrase, false, true);
    }, delaySec * 1000);
  };

  useEffect(() => {
    disposedRef.current = false;
    const el = containerRef.current;
    if (!el) return;

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13.5,
      lineHeight: 1.28,
      fontFamily: '"Cascadia Mono", "JetBrains Mono", Consolas, monospace',
      theme: getTerminalTheme(terminalThemeId).palette,
    });
    termRef.current = term;

    const fit = new FitAddon();
    fitRef.current = fit;
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    term.open(el);
    fit.fit();

    term.onData((data) => {
      if (sessionRef.current) {
        void api.writeSsh(sessionRef.current, data);
      }
    });

    let unlistenOut: (() => void) | null = null;
    let unlistenExit: (() => void) | null = null;

    const setupListeners = async () => {
      unlistenOut = await listen<{ sessionId: string; data: string }>(
        "ssh-output",
        (ev) => {
          if (ev.payload.sessionId === sessionRef.current) {
            term.write(ev.payload.data);
          }
        },
      );
      unlistenExit = await listen<{ sessionId: string; cleanExit?: boolean }>(
        "ssh-exit",
        (ev) => {
          if (ev.payload.sessionId === sessionRef.current) {
            sessionRef.current = null;
            if (!ev.payload.cleanExit && autoReconnectRef.current) {
              scheduleAutoReconnect();
            } else {
              term.writeln("\r\n\x1b[90m[SSH connection closed]\x1b[0m");
              setPhase("exited");
            }
          }
        },
      );

      if (initialUsername.trim()) {
        void startTerminal(initialUsername.trim());
      }
    };

    void setupListeners();

    const ro = new ResizeObserver(() => {
      if (disposedRef.current || !fitRef.current) return;
      try {
        fitRef.current.fit();
        if (sessionRef.current) {
          void api.resizeSsh(sessionRef.current, term.cols, term.rows);
        }
      } catch {
        // ignore
      }
    });
    ro.observe(el);

    return () => {
      disposedRef.current = true;
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      ro.disconnect();
      unlistenOut?.();
      unlistenExit?.();
      if (sessionRef.current) {
        const sid = sessionRef.current;
        sessionRef.current = null;
        void api.closeSsh(sid);
      }
      term.dispose();
      termRef.current = null;
    };
  }, [targetHost, targetPort]);

  const handleAuthSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim()) {
      setError("Username is required.");
      return;
    }
    void startTerminal(
      username.trim(),
      password || undefined,
      privateKeyPath || undefined,
      passphrase || undefined,
      savePassword,
    );
  };

  return (
    <div
      className="relative flex h-full w-full flex-col"
      style={{ backgroundColor: preset.palette.background ?? "#141724" }}
    >
      {phase === "connected" && (
        <div className="relative z-30 flex h-[36px] shrink-0 items-center justify-between border-b border-white/10 bg-black/25 px-3 text-xs text-[#c7d0e6]">
          <div className="flex min-w-0 items-center gap-2 font-mono text-[11.5px]">
            <span className="inline-block h-2 w-2 rounded-full bg-[#38bdf8]" />
            <span className="truncate font-semibold text-white">
              {username}@{displayHostname}
            </span>
            {tunneled && (
              <span className="inline-flex items-center gap-1 rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-[#e2e8f0]">
                <CloudflareIcon className="h-3 w-3" />
                {targetHost}:{targetPort}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAutoReconnect((v) => !v)}
              title="Toggle Mosh-style auto-reconnect on minor network drops"
              className={`flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition ${
                autoReconnect
                  ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-200"
                  : "border-white/15 bg-white/8 text-[#9aa4bf] hover:bg-white/15"
              }`}
            >
              <Wifi className="h-3 w-3" />
              <span>Auto-Reconnect</span>
            </button>
            {onOpenSftp && (
              <button
                type="button"
                onClick={onOpenSftp}
                className="flex h-6 items-center gap-1.5 rounded-md border border-white/15 bg-white/8 px-2.5 text-[11px] font-semibold text-white transition hover:bg-white/15"
              >
                <FolderSync className="h-3.5 w-3.5 text-[#38bdf8]" />
                <span>SFTP</span>
              </button>
            )}

            <div className="relative">
              <button
                type="button"
                onClick={() => setSnippetsOpen((v) => !v)}
                className="flex h-6 items-center gap-1.5 rounded-md border border-white/15 bg-white/8 px-2.5 text-[11px] font-semibold text-white transition hover:bg-white/15"
              >
                <Code2 className="h-3.5 w-3.5 text-[#60a5fa]" />
                <span>Snippets</span>
                <span className="rounded bg-white/15 px-1 text-[10px]">
                  {snippets.length}
                </span>
              </button>

              <OriginMenu
                open={snippetsOpen}
                onClose={() => {
                  setSnippetsOpen(false);
                  setCreatingSnippet(false);
                }}
                align="right"
                origin="top right"
                className="w-[340px] border-white/15 bg-[#1b1f2e] p-2 text-[#f0f3fa]"
              >
                <div className="flex items-center gap-1.5 pb-2">
                  <div className="flex flex-1 items-center gap-1.5 rounded-lg border border-white/12 bg-[#121521] px-2.5 py-1.5">
                    <Search className="h-3.5 w-3.5 text-[#8a93ab]" />
                    <input
                      autoFocus
                      value={snippetQuery}
                      onChange={(e) => setSnippetQuery(e.target.value)}
                      placeholder="Filter snippets..."
                      className="min-w-0 flex-1 bg-transparent text-xs text-white outline-none placeholder:text-[#6f7891]"
                    />
                  </div>
                  <button
                    type="button"
                    title="New snippet"
                    onClick={() => setCreatingSnippet((v) => !v)}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#1085ee] text-white hover:bg-[#2693ff]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>

                {creatingSnippet && (
                  <form
                    onSubmit={handleSaveInlineSnippet}
                    className="mb-2 space-y-1.5 rounded-lg border border-white/12 bg-[#121521] p-2"
                  >
                    <input
                      value={newSnippetName}
                      onChange={(e) => setNewSnippetName(e.target.value)}
                      placeholder="Title"
                      className="w-full rounded border border-white/12 bg-[#1b1f2e] px-2 py-1 text-xs text-white outline-none focus:border-[#2693ff]"
                    />
                    <textarea
                      rows={2}
                      value={newSnippetCmd}
                      onChange={(e) => setNewSnippetCmd(e.target.value)}
                      placeholder="Command..."
                      className="w-full resize-none rounded border border-white/12 bg-[#1b1f2e] px-2 py-1 font-mono text-[11px] text-white outline-none focus:border-[#2693ff]"
                    />
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setCreatingSnippet(false)}
                        className="rounded px-2 py-1 text-[11px] text-[#9aa4bf] hover:bg-white/10"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="rounded bg-[#1085ee] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#2693ff]"
                      >
                        Save
                      </button>
                    </div>
                  </form>
                )}

                <div className="max-h-64 space-y-1 overflow-y-auto">
                  {filteredSnippets.length === 0 ? (
                    <div className="py-5 text-center text-[11px] text-[#8a93ab]">
                      {snippets.length === 0
                        ? "No snippets yet — click + to add one"
                        : "No matching snippets"}
                    </div>
                  ) : (
                    filteredSnippets.map((sn) => (
                      <div
                        key={sn.id}
                        className="group rounded-lg border border-white/8 bg-[#121521] p-2 hover:border-[#2693ff]/50"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-white">
                            {sn.name}
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              title="Insert without running"
                              onClick={() => void sendSnippet(sn.command, false)}
                              className="inline-flex items-center gap-1 rounded border border-white/12 bg-white/6 px-1.5 py-0.5 text-[10px] font-medium text-[#cbd5e1] hover:bg-white/15"
                            >
                              <CornerDownLeft className="h-2.5 w-2.5" />
                              Insert
                            </button>
                            <button
                              type="button"
                              title="Run command (Enter)"
                              onClick={() => void sendSnippet(sn.command, true)}
                              className="inline-flex items-center gap-1 rounded bg-[#1085ee] px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-[#2693ff]"
                            >
                              <Play className="h-2.5 w-2.5" />
                              Run
                            </button>
                          </div>
                        </div>
                        <pre className="mt-1 truncate font-mono text-[10px] text-[#9aa4bf]">
                          {sn.command}
                        </pre>
                      </div>
                    ))
                  )}
                </div>
              </OriginMenu>
            </div>
          </div>
        </div>
      )}

      <div ref={containerRef} className="min-h-0 flex-1 w-full" />

      {phase === "connecting" && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#141724]/92 backdrop-blur-xs">
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-white/10 bg-[#1b1f2e] px-8 py-6 text-center text-[#f0f3fa] shadow-2xl">
            <ProtocolIcon protocol="ssh" className="h-8 w-8" />
            <div className="text-sm font-semibold">
              Connecting to {displayHostname}
            </div>
            {tunneled && (
              <div className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-white/5 px-2.5 py-1 font-mono text-[11px] text-[#a6aec5]">
                <CloudflareIcon className="h-3.5 w-3.5" />
                <span>
                  {targetHost}:{targetPort}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {phase === "auth" && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#141724]/92 p-6 backdrop-blur-xs">
          <form
            onSubmit={handleAuthSubmit}
            className="w-full max-w-sm rounded-2xl border border-white/12 bg-[#1b1f2e] p-6 text-[#f0f3fa] shadow-2xl"
          >
            <div className="flex items-center gap-3">
              <ProtocolIcon protocol="ssh" className="h-8 w-8 shrink-0" />
              <div className="min-w-0">
                <h3 className="truncate text-sm font-semibold">{displayHostname}</h3>
                <div className="flex items-center gap-1.5 font-mono text-[11px] text-[#9aa4bf]">
                  {tunneled && <CloudflareIcon className="h-3 w-3 shrink-0" />}
                  <span className="truncate">
                    {targetHost}:{targetPort}
                  </span>
                </div>
              </div>
            </div>

            {error && (
              <div className="mt-4 rounded-lg border border-[#f87171]/40 bg-[#f87171]/12 px-3 py-2 text-xs text-[#fca5a5]">
                {error}
              </div>
            )}

            <div className="mt-4 space-y-3 text-xs">
              <label className="block">
                <span className="mb-1 flex items-center gap-1.5 font-semibold text-[#b8c1d9]">
                  <User className="h-3.5 w-3.5" />
                  Username
                </span>
                <input
                  autoFocus={!initialUsername}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="root / ubuntu"
                  className="w-full rounded-lg border border-white/12 bg-[#121521] px-3 py-2 text-[#f0f3fa] outline-none focus:border-[#2693ff]"
                />
              </label>

              <label className="block">
                <span className="mb-1 flex items-center gap-1.5 font-semibold text-[#b8c1d9]">
                  <Lock className="h-3.5 w-3.5" />
                  Password
                </span>
                <input
                  autoFocus={Boolean(initialUsername)}
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password (optional if using SSH key)"
                  className="w-full rounded-lg border border-white/12 bg-[#121521] px-3 py-2 text-[#f0f3fa] outline-none focus:border-[#2693ff]"
                />
              </label>

              {hostId && (
                <label className="flex cursor-pointer items-center gap-2 text-xs text-[#cbd5e1]">
                  <input
                    type="checkbox"
                    checked={savePassword}
                    onChange={(e) => setSavePassword(e.target.checked)}
                    className="accent-[#1085ee]"
                  />
                  <span>Save password (DPAPI encrypted)</span>
                </label>
              )}

              {localKeys.length > 0 && (
                <label className="block">
                  <span className="mb-1 flex items-center gap-1.5 font-semibold text-[#b8c1d9]">
                    <KeyRound className="h-3.5 w-3.5" />
                    Private Key (optional)
                  </span>
                  <select
                    value={privateKeyPath}
                    onChange={(e) => setPrivateKeyPath(e.target.value)}
                    className="w-full rounded-lg border border-white/12 bg-[#121521] px-2.5 py-2 text-[#f0f3fa] outline-none focus:border-[#2693ff]"
                  >
                    <option value="">Auto-detect (~/.ssh/)</option>
                    {localKeys.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {privateKeyPath && (
                <label className="block">
                  <span className="mb-1 block font-semibold text-[#b8c1d9]">
                    Key Passphrase
                  </span>
                  <input
                    type="password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="Leave blank if unencrypted"
                    className="w-full rounded-lg border border-white/12 bg-[#121521] px-3 py-2 text-[#f0f3fa] outline-none focus:border-[#2693ff]"
                  />
                </label>
              )}
            </div>

            <ProgressButton
              type="submit"
              status={btnState}
              idleLabel="Connect SSH"
              loadingLabel="Authenticating..."
              doneLabel="Connected"
              className="mt-5 h-9 w-full rounded-lg bg-[#1085ee] text-xs font-semibold text-white hover:bg-[#2693ff]"
            />
          </form>
        </div>
      )}

      {phase === "reconnecting" && (
        <div className="absolute right-4 bottom-3 z-20 flex items-center gap-2 rounded-lg border border-amber-400/40 bg-[#1b1f2e]/95 px-3 py-1.5 text-xs text-amber-200 shadow-md">
          <RotateCw className="h-3.5 w-3.5 animate-spin text-amber-400" />
          <span>{retryStatus ?? "Reconnecting…"}</span>
          <button
            type="button"
            onClick={() => {
              if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
              const c = credsRef.current;
              void startTerminal(c.authUser, c.authPassword, c.authKeyPath, c.authPassphrase, false, true);
            }}
            className="rounded bg-[#1085ee] px-2 py-0.5 font-semibold text-white hover:bg-[#2693ff]"
          >
            Retry Now
          </button>
        </div>
      )}

      {phase === "exited" && (
        <div className="absolute right-4 bottom-3 z-20 flex items-center gap-2 rounded-lg border border-white/15 bg-[#1b1f2e]/95 px-3 py-1.5 text-xs text-[#b8c1d9] shadow-md">
          <span>Disconnected</span>
          <button
            type="button"
            onClick={() => {
              const c = credsRef.current;
              void startTerminal(c.authUser, c.authPassword, c.authKeyPath, c.authPassphrase, false, true);
            }}
            className="rounded bg-[#1085ee] px-2 py-0.5 font-semibold text-white hover:bg-[#2693ff]"
          >
            Reconnect
          </button>
        </div>
      )}
    </div>
  );
}
