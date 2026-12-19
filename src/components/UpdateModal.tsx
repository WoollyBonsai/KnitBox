import { useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { CheckCircle2, Download, ExternalLink, ShieldCheck, X } from "lucide-react";
import { api } from "../api";
import knitboxIcon from "../assets/knitbox-icon.png";
import { ProgressButton } from "./motion/primitives";

interface UpdateModalProps {
  open: boolean;
  update: Update | null;
  onClose: () => void;
  onUpdateDismissed: () => void;
}

function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "Unknown size";
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(2)} MB`;
}

export function UpdateModal({
  open,
  update,
  onClose,
  onUpdateDismissed,
}: UpdateModalProps) {
  const [stage, setStage] = useState<
    "prompt" | "downloading" | "installing" | "cancelled" | "error"
  >("prompt");
  const [downloadedBytes, setDownloadedBytes] = useState(0);
  const [totalBytes, setTotalBytes] = useState<number>(() => {
    const rawSize = (update?.rawJson as Record<string, unknown> | undefined)?.size;
    return typeof rawSize === "number" ? rawSize : 0;
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const cancelledRef = useRef(false);

  if (!update) return null;

  const manifestSize = (() => {
    const raw = update.rawJson as Record<string, unknown> | undefined;
    if (typeof raw?.size === "number") return raw.size;
    return totalBytes;
  })();

  const effectiveTotal = totalBytes > 0 ? totalBytes : manifestSize;
  const pct =
    effectiveTotal > 0
      ? Math.min(100, Math.round((downloadedBytes / effectiveTotal) * 100))
      : 0;

  const handleInstall = async () => {
    cancelledRef.current = false;
    setErrorMsg(null);
    setDownloadedBytes(0);
    setStage("downloading");

    try {
      let running = 0;
      await update.download((event) => {
        if (cancelledRef.current) return;
        if (event.event === "Started") {
          if (event.data.contentLength && event.data.contentLength > 0) {
            setTotalBytes(event.data.contentLength);
          }
        } else if (event.event === "Progress") {
          running += event.data.chunkLength;
          setDownloadedBytes(running);
        } else if (event.event === "Finished") {
          if (running > 0 && effectiveTotal === 0) {
            setTotalBytes(running);
          }
        }
      });

      if (cancelledRef.current) {
        await update.close().catch(() => {});
        setStage("cancelled");
        return;
      }

      setStage("installing");
      // Checkpoint SQLite WAL & close child tunnels cleanly before NSIS passive install
      await api.prepareForUpdate();
      await update.install({ restartAfterInstall: true });
      await relaunch();
    } catch (err) {
      if (cancelledRef.current) {
        setStage("cancelled");
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setStage("error");
    }
  };

  const handleCancel = async () => {
    if (stage === "downloading") {
      cancelledRef.current = true;
      await update.close().catch(() => {});
      setStage("cancelled");
      setDownloadedBytes(0);
    } else if (stage !== "installing") {
      onUpdateDismissed();
      onClose();
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-6 backdrop-blur-[2px]"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 6 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className="w-full max-w-md rounded-2xl border border-[var(--t-border)] bg-[var(--t-surface)] p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src={knitboxIcon}
                  alt="KnitBox"
                  className="h-11 w-11 rounded-xl border border-[var(--t-border)]"
                />
                <div>
                  <h2 className="text-[16px] font-semibold text-[var(--t-text)]">
                    KnitBox v{update.version} Available
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--t-text-muted)]">
                    Current: v{update.currentVersion}
                    {effectiveTotal > 0 ? ` • Download size: ${formatSize(effectiveTotal)}` : ""}
                  </p>
                </div>
              </div>

              {stage !== "installing" && (
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg p-1 text-[var(--t-text-muted)] hover:bg-[var(--t-hover)] hover:text-[var(--t-text)]"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {update.body && (
              <div className="mt-4 max-h-36 overflow-y-auto rounded-xl border border-[var(--t-border)] bg-[var(--t-surface-elevated)] p-3 text-xs leading-relaxed whitespace-pre-wrap text-[var(--t-text-secondary)]">
                {update.body}
              </div>
            )}

            <div className="mt-4 flex items-center gap-2 rounded-xl border border-[var(--t-border)] bg-[var(--t-surface-elevated)] px-3.5 py-2.5 text-xs text-[var(--t-text-secondary)]">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--t-accent)]" />
              <span>
                Ed25519 verified • Your hosts, DPAPI passwords, and snippets in{" "}
                <span className="font-mono text-[var(--t-text)]">%APPDATA%\KnitBox</span> stay
                preserved.
              </span>
            </div>

            {stage === "downloading" && (
              <div className="mt-4 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--t-text)]">
                    Downloading update...
                  </span>
                  <span className="font-mono text-[var(--t-text-secondary)]">
                    {formatSize(downloadedBytes)}
                    {effectiveTotal > 0 ? ` / ${formatSize(effectiveTotal)} (${pct}%)` : ""}
                  </span>
                </div>
                <div className="h-2.5 overflow-hidden rounded-full bg-[var(--t-input-bg)]">
                  <div
                    className="h-full bg-[var(--t-accent)] transition-all duration-150"
                    style={{ width: `${effectiveTotal > 0 ? pct : 35}%` }}
                  />
                </div>
              </div>
            )}

            {stage === "installing" && (
              <div className="mt-4 flex items-center gap-2 rounded-xl bg-[var(--t-accent-soft)] px-3.5 py-2.5 text-xs font-semibold text-[var(--t-accent)]">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  Checkpointed database &amp; launching installer — KnitBox will close and
                  reopen automatically.
                </span>
              </div>
            )}

            {stage === "cancelled" && (
              <div className="mt-4 rounded-xl border border-[var(--t-border)] bg-[var(--t-surface-elevated)] px-3.5 py-2.5 text-xs text-[var(--t-text-secondary)]">
                Download cancelled and temporary bytes cleared.
              </div>
            )}

            {stage === "error" && errorMsg && (
              <div className="mt-4 rounded-xl border border-[var(--t-danger)]/40 bg-[var(--t-danger)]/10 px-3.5 py-2.5 text-xs text-[var(--t-danger)]">
                {errorMsg}
              </div>
            )}

            <div className="mt-5 flex items-center justify-between gap-2">
              <a
                href="https://github.com/WoollyBonsai/KnitBox/releases"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--t-text-secondary)] hover:text-[var(--t-accent)]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Manual installer</span>
              </a>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={stage === "installing"}
                  onClick={() => void handleCancel()}
                  className="rounded-lg border border-[var(--t-border)] px-3.5 py-2 text-xs font-semibold text-[var(--t-text-secondary)] hover:bg-[var(--t-hover)] disabled:opacity-40"
                >
                  {stage === "downloading" ? "Cancel Download" : "Later"}
                </button>

                {(stage === "prompt" || stage === "cancelled" || stage === "error") && (
                  <ProgressButton
                    status="idle"
                    idleLabel="Install & Restart"
                    onClick={() => void handleInstall()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--t-accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--t-accent-hover)]"
                  />
                )}

                {stage === "downloading" && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--t-accent)]/20 px-4 py-2 text-xs font-semibold text-[var(--t-accent)]">
                    <Download className="h-3.5 w-3.5 animate-bounce" />
                    <span>Downloading</span>
                  </span>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
