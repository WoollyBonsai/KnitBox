import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { listen } from "@tauri-apps/api/event";
import { KeyRound, Lock, User } from "lucide-react";
import { api } from "../api";
import { getTerminalTheme } from "../data/terminalThemes";
import { CloudflareIcon, ProtocolIcon } from "./icons/BrandIcons";
import { ProgressButton } from "./motion/primitives";

interface SshViewProps {
  targetHost: string;
  targetPort: number;
  displayHostname: string;
  initialUsername: string;
  tunneled: boolean;
  active: boolean;
  terminalThemeId: string;
  onAuthenticated?: (fingerprint: string) => void;
}

export function SshView({
  targetHost,
  targetPort,
  displayHostname,
  initialUsername,
  tunneled,
  active,
  terminalThemeId,
  onAuthenticated,
}: SshViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const sessionRef = useRef<string | null>(null);
  const disposedRef = useRef(false);

  const [phase, setPhase] = useState<"connecting" | "auth" | "connected" | "exited">(
    initialUsername.trim() ? "connecting" : "auth",
  );
  const [username, setUsername] = useState(initialUsername);
  const [password, setPassword] = useState("");
  const [privateKeyPath, setPrivateKeyPath] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [localKeys, setLocalKeys] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [btnState, setBtnState] = useState<"idle" | "loading" | "done">("idle");

  const preset = getTerminalTheme(terminalThemeId);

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

  const startTerminal = async (
    authUser: string,
    authPassword?: string,
    authKeyPath?: string,
    authPassphrase?: string,
  ) => {
    setError(null);
    setBtnState("loading");
    if (phase !== "auth") setPhase("connecting");

    try {
      const cols = termRef.current?.cols || 100;
      const rows = termRef.current?.rows || 30;
      const res = await api.connectSsh({
        host: targetHost,
        port: targetPort,
        displayHostname,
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

      sessionRef.current = res.sessionId;
      setBtnState("done");
      setPhase("connected");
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
      if (msg.startsWith("AUTH_REQUIRED:")) {
        const clean = msg.replace(/^AUTH_REQUIRED:\s*/, "");
        // First silent auto-key probe shouldn't display an angry error if user just needs to enter password
        setError(authPassword || authKeyPath ? clean : null);
        setPhase("auth");
      } else {
        setError(msg);
        setPhase("auth");
      }
    }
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
      unlistenExit = await listen<{ sessionId: string }>("ssh-exit", (ev) => {
        if (ev.payload.sessionId === sessionRef.current) {
          term.writeln("\r\n\x1b[90m[SSH connection closed]\x1b[0m");
          sessionRef.current = null;
          setPhase("exited");
        }
      });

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
    );
  };

  return (
    <div
      className="relative h-full w-full"
      style={{ backgroundColor: preset.palette.background ?? "#141724" }}
    >
      <div ref={containerRef} className="h-full w-full" />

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
                <span>{targetHost}:{targetPort}</span>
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
                <span className="mb-1 flex items-center gap-1.5 font-medium text-[#b8c1d9]">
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
                <span className="mb-1 flex items-center gap-1.5 font-medium text-[#b8c1d9]">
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

              {localKeys.length > 0 && (
                <label className="block">
                  <span className="mb-1 flex items-center gap-1.5 font-medium text-[#b8c1d9]">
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
                  <span className="mb-1 block font-medium text-[#b8c1d9]">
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

      {phase === "exited" && (
        <div className="absolute right-4 bottom-3 z-20 flex items-center gap-2 rounded-lg border border-white/15 bg-[#1b1f2e]/95 px-3 py-1.5 text-xs text-[#b8c1d9] shadow-md">
          <span>Disconnected</span>
          <button
            type="button"
            onClick={() => {
              setPhase("auth");
              setBtnState("idle");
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
