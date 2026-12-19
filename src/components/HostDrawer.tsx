import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Lock, X } from "lucide-react";
import {
  DEFAULT_PORTS,
  type CreateHostInput,
  type HostEntry,
  type HostGroup,
  type Protocol,
} from "../types";
import { CloudflareIcon, ProtocolIcon } from "./icons/BrandIcons";
import { ProgressButton, SquashToggle } from "./motion/primitives";

interface HostDrawerProps {
  open: boolean;
  initial?: HostEntry | null;
  prefillAddress?: string;
  prefillProtocol?: Protocol;
  groups: HostGroup[];
  onClose: () => void;
  onSave: (input: CreateHostInput, existingId?: string) => Promise<void>;
}

const PROTOCOLS: { id: Protocol; label: string }[] = [
  { id: "ssh", label: "SSH" },
  { id: "sftp", label: "SFTP" },
  { id: "ftp", label: "FTP" },
  { id: "rdp", label: "RDP" },
  { id: "vnc", label: "VNC" },
  { id: "telnet", label: "Telnet" },
  { id: "serial", label: "Serial" },
  { id: "browser", label: "Browser" },
];

export function HostDrawer({
  open,
  initial,
  prefillAddress = "",
  prefillProtocol = "ssh",
  groups,
  onClose,
  onSave,
}: HostDrawerProps) {
  const [name, setName] = useState("");
  const [protocol, setProtocol] = useState<Protocol>("ssh");
  const [hostname, setHostname] = useState("");
  const [port, setPort] = useState<number>(22);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [groupId, setGroupId] = useState("");
  const [useCloudflared, setUseCloudflared] = useState(false);
  const [preroutedPort, setPreroutedPort] = useState(true);
  const [tagsRaw, setTagsRaw] = useState("");
  const [notes, setNotes] = useState("");
  const [favorite, setFavorite] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "loading" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const initialProto = initial?.protocol ?? prefillProtocol ?? "ssh";
    setName(initial?.name ?? prefillAddress);
    setProtocol(initialProto);
    setHostname(initial?.hostname ?? prefillAddress);
    setPort(initial?.port ?? DEFAULT_PORTS[initialProto]);
    setUsername(initial?.username ?? "");
    setPassword("");
    setClearPassword(false);
    setGroupId(initial?.groupId ?? "");
    setUseCloudflared(initial?.useCloudflared ?? false);
    setPreroutedPort(initial?.preroutedPort ?? true);
    setTagsRaw((initial?.tags ?? []).join(", "));
    setNotes(initial?.notes ?? "");
    setFavorite(initial?.favorite ?? false);
    setSaveState("idle");
    setError(null);
  }, [open, initial, prefillAddress, prefillProtocol]);

  const showPortField = !useCloudflared || !preroutedPort;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hostname.trim()) {
      setError(
        useCloudflared
          ? "Cloudflare tunnel hostname is required."
          : "IP or hostname is required.",
      );
      return;
    }
    setSaveState("loading");
    setError(null);
    try {
      const tags = tagsRaw
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      await onSave(
        {
          name: name.trim() || hostname.trim(),
          protocol,
          hostname: hostname.trim(),
          port: showPortField ? Number(port) || DEFAULT_PORTS[protocol] : 0,
          username: username.trim(),
          groupId: groupId || null,
          useCloudflared,
          preroutedPort,
          password: password || undefined,
          clearPassword,
          tags,
          notes,
          favorite,
        },
        initial?.id,
      );
      setSaveState("done");
      window.setTimeout(onClose, 280);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaveState("idle");
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 z-40 bg-black/25"
          />
          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 420, damping: 36, mass: 0.9 }}
            className="fixed inset-y-0 right-0 z-50 flex w-[400px] max-w-[92vw] flex-col border-l border-[var(--t-border)] bg-[var(--t-surface)] pt-[44px] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--t-border)] px-5 py-3.5">
              <h2 className="text-[15px] font-semibold text-[var(--t-text)]">
                {initial ? "Edit Host" : "New Host"}
              </h2>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-[var(--t-text-muted)] hover:bg-[var(--t-hover)] hover:text-[var(--t-text)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="flex flex-1 flex-col overflow-hidden">
              <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-[13px]">
                {error && (
                  <div className="rounded-lg border border-[var(--t-danger)]/40 bg-[var(--t-danger)]/10 px-3 py-2 text-xs text-[var(--t-danger)]">
                    {error}
                  </div>
                )}

                <div className="rounded-xl border border-[var(--t-border)] bg-[var(--t-surface-elevated)] p-3.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <CloudflareIcon className="h-5 w-5" />
                      <span className="font-semibold text-[var(--t-text)]">
                        Cloudflared Tunnel
                      </span>
                    </div>
                    <SquashToggle
                      checked={useCloudflared}
                      onChange={setUseCloudflared}
                      size="sm"
                      ariaLabel="Use Cloudflared Tunnel"
                    />
                  </div>

                  {useCloudflared && (
                    <div className="mt-3 space-y-2 border-t border-[var(--t-border)] pt-2.5">
                      <p className="text-[11.5px] leading-relaxed text-[var(--t-text-muted)]">
                        {preroutedPort
                          ? "Self-pointed tunnel: binds an automatic local 127.0.0.1 proxy port without needing an IP or remote port."
                          : "Custom target port will be passed to cloudflared via --destination."}
                      </p>
                      <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--t-text-secondary)]">
                        <input
                          type="checkbox"
                          checked={!preroutedPort}
                          onChange={(e) => setPreroutedPort(!e.target.checked)}
                          className="accent-[var(--t-accent)]"
                        />
                        <span>Specify target port (if tunnel is not pre-routed)</span>
                      </label>
                    </div>
                  )}
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[var(--t-text-secondary)]">
                    {useCloudflared ? "Cloudflared Hostname" : "IP or Hostname"}
                  </label>
                  <input
                    autoFocus
                    value={hostname}
                    onChange={(e) => setHostname(e.target.value)}
                    placeholder={
                      useCloudflared
                        ? protocol === "vnc"
                          ? "vnc.yourdomain.com"
                          : "ssh.yourdomain.com"
                        : "192.168.1.10 or host.local"
                    }
                    className="w-full rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-3 py-2 font-mono text-[13px] text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
                  />
                </div>

                <div className={`grid gap-2.5 ${showPortField ? "grid-cols-3" : "grid-cols-1"}`}>
                  <div className={showPortField ? "col-span-2" : ""}>
                    <label className="mb-1.5 block text-xs font-semibold text-[var(--t-text-secondary)]">
                      Label
                    </label>
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="prod-eu-1"
                      className="w-full rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-3 py-2 text-[13px] text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
                    />
                  </div>
                  {showPortField && (
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-[var(--t-text-secondary)]">
                        Port
                      </label>
                      <input
                        type="number"
                        value={port}
                        onChange={(e) => setPort(Number(e.target.value))}
                        className="w-full rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-2.5 py-2 font-mono text-[13px] text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
                      />
                    </div>
                  )}
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[var(--t-text-secondary)]">
                    Protocol
                  </label>
                  <div className="grid grid-cols-4 gap-1.5">
                    {PROTOCOLS.map((p) => {
                      const active = protocol === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setProtocol(p.id);
                            setPort(DEFAULT_PORTS[p.id]);
                          }}
                          className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-semibold transition ${
                            active
                              ? "border-[var(--t-accent)] bg-[var(--t-accent-soft)] text-[var(--t-accent)]"
                              : "border-[var(--t-border)] bg-[var(--t-surface-elevated)] text-[var(--t-text-secondary)] hover:bg-[var(--t-hover)]"
                          }`}
                        >
                          <ProtocolIcon protocol={p.id} className="h-3.5 w-3.5" />
                          <span>{p.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[var(--t-text-secondary)]">
                      Username
                    </label>
                    <input
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="root / ubuntu"
                      className="w-full rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-3 py-2 text-[13px] text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[var(--t-text-secondary)]">
                      Group
                    </label>
                    <select
                      value={groupId}
                      onChange={(e) => setGroupId(e.target.value)}
                      className="w-full rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-2.5 py-2 text-[13px] text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
                    >
                      <option value="">No group</option>
                      {groups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Encrypted Saved Password */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="flex items-center gap-1.5 text-xs font-semibold text-[var(--t-text-secondary)]">
                      <Lock className="h-3.5 w-3.5" />
                      Password (DPAPI Encrypted)
                    </label>
                    {initial?.hasPassword && !clearPassword && (
                      <button
                        type="button"
                        onClick={() => {
                          setClearPassword(true);
                          setPassword("");
                        }}
                        className="text-[11px] font-semibold text-[var(--t-danger)] hover:underline"
                      >
                        Clear saved
                      </button>
                    )}
                  </div>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (e.target.value) setClearPassword(false);
                    }}
                    placeholder={
                      initial?.hasPassword && !clearPassword
                        ? "•••••••• (saved — type to replace)"
                        : "Optional — saved encrypted locally"
                    }
                    className="w-full rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-3 py-2 text-[13px] text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[var(--t-text-secondary)]">
                    Tags
                  </label>
                  <input
                    value={tagsRaw}
                    onChange={(e) => setTagsRaw(e.target.value)}
                    placeholder="prod, homelab, linux"
                    className="w-full rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-3 py-2 text-[13px] text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[var(--t-text-secondary)]">
                    Notes
                  </label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full resize-none rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-3 py-2 text-[13px] text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
                  />
                </div>

                <div className="flex items-center justify-between rounded-xl border border-[var(--t-border)] bg-[var(--t-surface-elevated)] px-3.5 py-2.5">
                  <span className="font-semibold text-[var(--t-text)]">Favorite</span>
                  <SquashToggle
                    checked={favorite}
                    onChange={setFavorite}
                    size="sm"
                    ariaLabel="Pin host to favorites"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 border-t border-[var(--t-border)] px-5 py-3.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-[var(--t-border)] px-4 py-2 text-[13px] font-semibold text-[var(--t-text-secondary)] hover:bg-[var(--t-hover)]"
                >
                  Cancel
                </button>
                <ProgressButton
                  type="submit"
                  status={saveState}
                  idleLabel={initial ? "Save changes" : "Save host"}
                  loadingLabel="Saving..."
                  doneLabel="Saved"
                  className="flex-1 rounded-lg bg-[var(--t-accent)] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[var(--t-accent-hover)]"
                />
              </div>
            </form>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
