import { useEffect, useState } from "react";
import { Lock, Monitor, Play, RotateCw, Shield, User } from "lucide-react";
import { api } from "../api";
import { CloudflareIcon, ProtocolIcon } from "./icons/BrandIcons";
import { ProgressButton } from "./motion/primitives";

interface RdpViewProps {
  hostId?: string;
  targetHost: string;
  targetPort: number;
  displayHostname: string;
  displayPort?: number;
  initialUsername: string;
  tunneled: boolean;
  onRestartTunnel?: () => Promise<{ host: string; port: number }>;
  onPasswordSaved?: () => void;
  onLaunched?: (statusMsg: string) => void;
}

const RESOLUTIONS = [
  { id: "full", label: "Fullscreen", w: 0, h: 0 },
  { id: "1080p", label: "1920 × 1080", w: 1920, h: 1080 },
  { id: "900p", label: "1600 × 900", w: 1600, h: 900 },
  { id: "720p", label: "1280 × 720", w: 1280, h: 720 },
];

export function RdpView({
  hostId,
  targetHost,
  targetPort,
  displayHostname,
  displayPort,
  initialUsername,
  tunneled,
  onRestartTunnel,
  onPasswordSaved,
  onLaunched,
}: RdpViewProps) {
  const [username, setUsername] = useState(initialUsername);
  const [password, setPassword] = useState("");
  const [savePassword, setSavePassword] = useState(Boolean(hostId));
  const [resId, setResId] = useState("1080p");
  const [admin, setAdmin] = useState(false);
  const [multimon, setMultimon] = useState(false);
  const [liveTarget, setLiveTarget] = useState({ host: targetHost, port: targetPort });
  const [btnState, setBtnState] = useState<"idle" | "loading" | "done">("idle");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLiveTarget({ host: targetHost, port: targetPort });
  }, [targetHost, targetPort]);

  const launch = async (restartTunnel = false) => {
    setBtnState("loading");
    setError(null);
    try {
      let host = liveTarget.host;
      let port = liveTarget.port;
      if (restartTunnel && tunneled && onRestartTunnel) {
        const restarted = await onRestartTunnel();
        host = restarted.host;
        port = restarted.port;
        setLiveTarget({ host, port });
      }
      if (hostId && savePassword && password) {
        await api.saveHostPassword(hostId, password);
        onPasswordSaved?.();
      }
      const preset = RESOLUTIONS.find((r) => r.id === resId) ?? RESOLUTIONS[1];
      const msg = await api.launchRdpSession({
        hostId,
        host,
        port,
        username: username.trim() || undefined,
        password: password || undefined,
        width: preset.w || undefined,
        height: preset.h || undefined,
        fullscreen: preset.id === "full",
        admin,
        multimon,
      });
      setStatusMsg(msg);
      setBtnState("done");
      onLaunched?.(msg);
      window.setTimeout(() => setBtnState("idle"), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBtnState("idle");
    }
  };

  useEffect(() => {
    void launch(false);
    // Launch mstsc automatically once when the RDP tab opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetHost, targetPort]);

  const endpointLabel = displayPort
    ? `${displayHostname}:${displayPort}`
    : displayHostname;

  return (
    <div className="flex h-full items-center justify-center overflow-y-auto bg-[var(--t-canvas)] p-6">
      <div className="w-full max-w-lg rounded-2xl border border-[var(--t-border)] bg-[var(--t-surface)] p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--t-border)] bg-[var(--t-surface-elevated)]">
              <ProtocolIcon protocol="rdp" className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[var(--t-text)]">
                Windows Remote Desktop (RDP)
              </h2>
              <p className="font-mono text-xs text-[var(--t-text-muted)]">
                {endpointLabel}
              </p>
            </div>
          </div>
          {tunneled && (
            <span className="inline-flex items-center gap-1 rounded-full bg-orange-500/15 px-2.5 py-1 text-[11px] font-semibold text-orange-400">
              <CloudflareIcon className="h-3.5 w-3.5" />
              {liveTarget.host}:{liveTarget.port}
            </span>
          )}
        </div>

        {statusMsg && (
          <div className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs font-medium text-emerald-500 dark:text-emerald-300">
            {statusMsg}
          </div>
        )}
        {error && (
          <div className="mt-4 rounded-xl border border-[var(--t-danger)]/40 bg-[var(--t-danger)]/10 px-3.5 py-2.5 text-xs text-[var(--t-danger)]">
            {error}
          </div>
        )}

        <div className="mt-5 space-y-3.5 text-[13px]">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-[var(--t-text-secondary)]">
                <User className="h-3.5 w-3.5" />
                Username
              </label>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="DOMAIN\\user or user"
                className="w-full rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-3 py-2 text-[13px] text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
              />
            </div>
            <div>
              <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-[var(--t-text-secondary)]">
                <Lock className="h-3.5 w-3.5" />
                Password
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={hostId ? "Uses saved DPAPI password if blank" : "Optional"}
                className="w-full rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-3 py-2 text-[13px] text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-[var(--t-text-secondary)]">
              <Monitor className="h-3.5 w-3.5" />
              Display Mode
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {RESOLUTIONS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setResId(r.id)}
                  className={`rounded-lg border px-2 py-1.5 text-xs font-semibold transition ${
                    resId === r.id
                      ? "border-[var(--t-accent)] bg-[var(--t-accent-soft)] text-[var(--t-accent)]"
                      : "border-[var(--t-border)] bg-[var(--t-surface-elevated)] text-[var(--t-text-secondary)] hover:bg-[var(--t-hover)]"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-4 pt-1 text-xs text-[var(--t-text-secondary)]">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={admin}
                onChange={(e) => setAdmin(e.target.checked)}
                className="accent-[var(--t-accent)]"
              />
              <Shield className="h-3.5 w-3.5" />
              Console / Admin (/admin)
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={multimon}
                onChange={(e) => setMultimon(e.target.checked)}
                className="accent-[var(--t-accent)]"
              />
              Multi-Monitor
            </label>
            {hostId && (
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={savePassword}
                  onChange={(e) => setSavePassword(e.target.checked)}
                  className="accent-[var(--t-accent)]"
                />
                Save password (DPAPI)
              </label>
            )}
          </div>
        </div>

        <div className="mt-6 flex items-center gap-2.5">
          <ProgressButton
            type="button"
            onClick={() => void launch(false)}
            status={btnState}
            idleLabel="Launch / Focus Remote Desktop"
            loadingLabel="Launching mstsc..."
            doneLabel="Launched"
            className="flex-1 rounded-lg bg-[var(--t-accent)] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[var(--t-accent-hover)]"
          />
          {tunneled && onRestartTunnel && (
            <button
              type="button"
              onClick={() => void launch(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--t-border)] bg-[var(--t-surface-elevated)] px-3.5 py-2 text-[13px] font-semibold text-[var(--t-text)] hover:bg-[var(--t-hover)]"
            >
              <RotateCw className="h-3.5 w-3.5" />
              Restart Tunnel
            </button>
          )}
          {!tunneled && (
            <button
              type="button"
              onClick={() => void launch(false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--t-border)] bg-[var(--t-surface-elevated)] px-3.5 py-2 text-[13px] font-semibold text-[var(--t-text)] hover:bg-[var(--t-hover)]"
            >
              <Play className="h-3.5 w-3.5" />
              Open
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
