import { useState } from "react";
import {
  ArrowRightLeft,
  Clock,
  Code2,
  Copy,
  Fingerprint,
  KeyRound,
  Plus,
  Trash2,
} from "lucide-react";
import type {
  ConnectionLog,
  CreateKeychainInput,
  CreatePortForwardInput,
  CreateSnippetInput,
  HostEntry,
  KeychainItem,
  KnownHost,
  PortForward,
  Snippet,
} from "../types";
import {
  HoldToConfirmButton,
  MagneticButton,
  ProgressButton,
  VelocityTiltCard,
} from "./motion/primitives";

/* ----------------------------- Keychain View ------------------------------ */
export function KeychainView({
  items,
  onCreate,
  onDelete,
}: {
  items: KeychainItem[];
  onCreate: (input: CreateKeychainInput) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<KeychainItem["kind"]>("ssh_key");
  const [username, setUsername] = useState("");
  const [publicKey, setPublicKey] = useState("");
  const [saveState, setSaveState] = useState<"idle" | "loading" | "done">("idle");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim()) return;
    setSaveState("loading");
    await onCreate({
      label: label.trim(),
      kind,
      username: username.trim(),
      publicKey: publicKey.trim(),
      fingerprint: "",
      notes: "",
    });
    setLabel("");
    setUsername("");
    setPublicKey("");
    setSaveState("done");
    window.setTimeout(() => setSaveState("idle"), 700);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-6">
      <div>
        <h1 className="text-lg font-semibold text-[var(--t-text)]">Keychain</h1>
        <p className="text-xs text-[var(--t-text-secondary)]">
          Manage SSH identities, certificates, and credential labels (DPAPI secret
          encryption wired in Phase 2).
        </p>
      </div>

      <form
        onSubmit={submit}
        className="rounded-xl border border-[var(--t-border)] bg-[var(--t-surface)] p-4"
      >
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Identity label"
            className="rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-3 py-2 text-xs text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
          />
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as KeychainItem["kind"])}
            className="rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-2.5 py-2 text-xs text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
          >
            <option value="ssh_key">SSH Key</option>
            <option value="password">Password</option>
            <option value="certificate">Certificate</option>
          </select>
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Default username"
            className="rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-3 py-2 text-xs text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
          />
          <ProgressButton
            type="submit"
            status={saveState}
            idleLabel="Add identity"
            loadingLabel="Saving"
            doneLabel="Added"
            className="rounded-lg bg-[var(--t-accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--t-accent-hover)]"
          />
        </div>
        <textarea
          rows={2}
          value={publicKey}
          onChange={(e) => setPublicKey(e.target.value)}
          placeholder="Optional public key (ssh-ed25519 AAAA...)"
          className="mt-2.5 w-full resize-none rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-3 py-2 font-mono text-[11px] text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
        />
      </form>

      {items.length === 0 ? (
        <EmptyBlock
          icon={<KeyRound className="h-6 w-6" />}
          title="No identities yet"
          subtitle="Add an SSH key or username profile to reuse across hosts."
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {items.map((item) => (
            <VelocityTiltCard
              key={item.id}
              className="rounded-xl border border-[var(--t-border)] bg-[var(--t-surface)] p-4 transition-colors hover:border-[var(--t-border-strong)]"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--t-accent-soft)] text-[var(--t-accent)]">
                    <KeyRound className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-[var(--t-text)]">
                      {item.label}
                    </div>
                    <div className="text-[11px] text-[var(--t-text-muted)]">
                      {item.kind.replace("_", " ").toUpperCase()}
                      {item.username ? ` • ${item.username}` : ""}
                    </div>
                  </div>
                </div>
                <HoldToConfirmButton
                  onConfirm={() => onDelete(item.id)}
                  className="rounded-lg border border-[var(--t-border)] px-2 py-1 text-[11px] text-[var(--t-text-muted)] hover:border-[var(--t-danger)]/50 hover:text-[var(--t-danger)]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </HoldToConfirmButton>
              </div>
              {item.publicKey && (
                <p className="mt-3 truncate rounded-lg bg-[var(--t-input-bg)] px-2.5 py-1.5 font-mono text-[10px] text-[var(--t-text-secondary)]">
                  {item.publicKey}
                </p>
              )}
            </VelocityTiltCard>
          ))}
        </div>
      )}
    </div>
  );
}

/* -------------------------- Port Forwarding View -------------------------- */
export function PortForwardingView({
  rules,
  hosts,
  onCreate,
  onDelete,
}: {
  rules: PortForward[];
  hosts: HostEntry[];
  onCreate: (input: CreatePortForwardInput) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [label, setLabel] = useState("");
  const [direction, setDirection] = useState<PortForward["direction"]>("local");
  const [bindPort, setBindPort] = useState(8080);
  const [targetHost, setTargetHost] = useState("127.0.0.1");
  const [targetPort, setTargetPort] = useState(80);
  const [hostId, setHostId] = useState("");
  const [saveState, setSaveState] = useState<"idle" | "loading" | "done">("idle");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim()) return;
    setSaveState("loading");
    await onCreate({
      label: label.trim(),
      direction,
      bindHost: "127.0.0.1",
      bindPort: Number(bindPort) || 8080,
      targetHost: targetHost.trim() || "127.0.0.1",
      targetPort: Number(targetPort) || 80,
      hostId: hostId || null,
    });
    setLabel("");
    setSaveState("done");
    window.setTimeout(() => setSaveState("idle"), 700);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-6">
      <div>
        <h1 className="text-lg font-semibold text-[var(--t-text)]">
          Port Forwarding
        </h1>
        <p className="text-xs text-[var(--t-text-secondary)]">
          Save Local (`-L`), Remote (`-R`), and Dynamic SOCKS (`-D`) forwarding rules.
        </p>
      </div>

      <form
        onSubmit={submit}
        className="rounded-xl border border-[var(--t-border)] bg-[var(--t-surface)] p-4"
      >
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-6">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Rule label"
            className="sm:col-span-2 rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-3 py-2 text-xs text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
          />
          <select
            value={direction}
            onChange={(e) => setDirection(e.target.value as PortForward["direction"])}
            className="rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-2 py-2 text-xs text-[var(--t-text)] outline-none"
          >
            <option value="local">Local (-L)</option>
            <option value="remote">Remote (-R)</option>
            <option value="dynamic">Dynamic (-D)</option>
          </select>
          <input
            type="number"
            value={bindPort}
            onChange={(e) => setBindPort(Number(e.target.value))}
            placeholder="Bind port"
            className="rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-2.5 py-2 font-mono text-xs text-[var(--t-text)] outline-none"
          />
          <input
            value={targetHost}
            onChange={(e) => setTargetHost(e.target.value)}
            placeholder="Target host"
            className="rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-2.5 py-2 font-mono text-xs text-[var(--t-text)] outline-none"
          />
          <input
            type="number"
            value={targetPort}
            onChange={(e) => setTargetPort(Number(e.target.value))}
            placeholder="Port"
            className="rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-2.5 py-2 font-mono text-xs text-[var(--t-text)] outline-none"
          />
        </div>
        <div className="mt-2.5 flex items-center justify-between gap-2.5">
          <select
            value={hostId}
            onChange={(e) => setHostId(e.target.value)}
            className="rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-2.5 py-1.5 text-xs text-[var(--t-text)] outline-none"
          >
            <option value="">Any SSH host</option>
            {hosts.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name} ({h.hostname})
              </option>
            ))}
          </select>
          <ProgressButton
            type="submit"
            status={saveState}
            idleLabel="Save rule"
            loadingLabel="Saving"
            doneLabel="Saved"
            className="rounded-lg bg-[var(--t-accent)] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[var(--t-accent-hover)]"
          />
        </div>
      </form>

      {rules.length === 0 ? (
        <EmptyBlock
          icon={<ArrowRightLeft className="h-6 w-6" />}
          title="No port forwarding rules"
          subtitle="Create a Local, Remote, or Dynamic rule to forward traffic over SSH."
        />
      ) : (
        <div className="space-y-2">
          {rules.map((r) => (
            <div
              key={r.id}
              className="flex items-center justify-between rounded-xl border border-[var(--t-border)] bg-[var(--t-surface)] px-4 py-3 text-xs"
            >
              <div className="flex items-center gap-3">
                <span className="rounded-md bg-[var(--t-accent-soft)] px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-[var(--t-accent)]">
                  {r.direction}
                </span>
                <div>
                  <div className="font-semibold text-[var(--t-text)]">{r.label}</div>
                  <div className="font-mono text-[11px] text-[var(--t-text-muted)]">
                    {r.bindHost}:{r.bindPort} &rarr; {r.targetHost}:{r.targetPort}
                  </div>
                </div>
              </div>
              <HoldToConfirmButton
                onConfirm={() => onDelete(r.id)}
                className="rounded-lg border border-[var(--t-border)] px-2.5 py-1 text-[11px] text-[var(--t-text-muted)] hover:border-[var(--t-danger)]/50 hover:text-[var(--t-danger)]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Hold</span>
              </HoldToConfirmButton>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ----------------------------- Snippets View ------------------------------ */
export function SnippetsView({
  snippets,
  onCreate,
  onDelete,
}: {
  snippets: Snippet[];
  onCreate: (input: CreateSnippetInput) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [saveState, setSaveState] = useState<"idle" | "loading" | "done">("idle");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !command.trim()) return;
    setSaveState("loading");
    await onCreate({ name: name.trim(), command: command.trim(), tags: [], notes: "" });
    setName("");
    setCommand("");
    setSaveState("done");
    window.setTimeout(() => setSaveState("idle"), 700);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-6">
      <div>
        <h1 className="text-lg font-semibold text-[var(--t-text)]">Snippets</h1>
        <p className="text-xs text-[var(--t-text-secondary)]">
          Store reusable shell commands and scripts to copy or inject into any session.
        </p>
      </div>

      <form
        onSubmit={submit}
        className="space-y-2.5 rounded-xl border border-[var(--t-border)] bg-[var(--t-surface)] p-4"
      >
        <div className="flex gap-2.5">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Snippet title (e.g. Docker cleanup)"
            className="flex-1 rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-3 py-2 text-xs text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
          />
          <ProgressButton
            type="submit"
            status={saveState}
            idleLabel="Save snippet"
            loadingLabel="Saving"
            doneLabel="Saved"
            className="rounded-lg bg-[var(--t-accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--t-accent-hover)]"
          />
        </div>
        <textarea
          rows={2}
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          placeholder="docker system prune -af --volumes"
          className="w-full resize-none rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-3 py-2 font-mono text-xs text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
        />
      </form>

      {snippets.length === 0 ? (
        <EmptyBlock
          icon={<Code2 className="h-6 w-6" />}
          title="No snippets saved"
          subtitle="Save repetitive commands once and copy or run them anywhere."
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {snippets.map((sn) => (
            <VelocityTiltCard
              key={sn.id}
              className="rounded-xl border border-[var(--t-border)] bg-[var(--t-surface)] p-4 transition-colors hover:border-[var(--t-border-strong)]"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="truncate text-sm font-semibold text-[var(--t-text)]">
                  {sn.name}
                </h3>
                <div className="flex items-center gap-1">
                  <MagneticButton
                    strength={0.2}
                    onClick={() => void navigator.clipboard.writeText(sn.command)}
                    className="rounded-lg p-1.5 text-[var(--t-text-muted)] hover:bg-[var(--t-hover)] hover:text-[var(--t-text)]"
                    title="Copy command"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </MagneticButton>
                  <HoldToConfirmButton
                    onConfirm={() => onDelete(sn.id)}
                    className="rounded-lg p-1.5 text-[var(--t-text-muted)] hover:text-[var(--t-danger)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </HoldToConfirmButton>
                </div>
              </div>
              <pre className="mt-2.5 overflow-x-auto rounded-lg bg-[var(--t-input-bg)] px-3 py-2 font-mono text-[11px] text-[var(--t-text-secondary)]">
                {sn.command}
              </pre>
            </VelocityTiltCard>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------------------------- Known Hosts View ---------------------------- */
export function KnownHostsView({
  entries,
  onDelete,
}: {
  entries: KnownHost[];
  onDelete: (id: string) => Promise<void>;
}) {
  return (
    <div className="mx-auto max-w-4xl space-y-5 p-6">
      <div>
        <h1 className="text-lg font-semibold text-[var(--t-text)]">Known Hosts</h1>
        <p className="text-xs text-[var(--t-text-secondary)]">
          Verified SSH host key fingerprints pinned by KnitBox.
        </p>
      </div>
      {entries.length === 0 ? (
        <EmptyBlock
          icon={<Fingerprint className="h-6 w-6" />}
          title="No known hosts yet"
          subtitle="Host fingerprints are recorded automatically when connecting over SSH."
        />
      ) : (
        <div className="space-y-2">
          {entries.map((kh) => (
            <div
              key={kh.id}
              className="flex items-center justify-between rounded-xl border border-[var(--t-border)] bg-[var(--t-surface)] px-4 py-3 text-xs"
            >
              <div>
                <div className="font-mono font-semibold text-[var(--t-text)]">
                  {kh.hostname}:{kh.port}
                </div>
                <div className="font-mono text-[11px] text-[var(--t-text-muted)]">
                  {kh.keyType} • {kh.fingerprint}
                </div>
              </div>
              <HoldToConfirmButton
                onConfirm={() => onDelete(kh.id)}
                className="rounded-lg border border-[var(--t-border)] px-2.5 py-1 text-[11px] text-[var(--t-text-muted)] hover:text-[var(--t-danger)]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Hold</span>
              </HoldToConfirmButton>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* -------------------------------- Logs View ------------------------------- */
export function LogsView({
  logs,
  onClear,
}: {
  logs: ConnectionLog[];
  onClear: () => Promise<void>;
}) {
  return (
    <div className="mx-auto max-w-4xl space-y-5 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold text-[var(--t-text)]">Logs</h1>
          <p className="text-xs text-[var(--t-text-secondary)]">
            Recent sessions, quick-connect launches, and tunnel events.
          </p>
        </div>
        {logs.length > 0 && (
          <HoldToConfirmButton
            onConfirm={onClear}
            className="rounded-lg border border-[var(--t-border)] bg-[var(--t-surface)] px-3 py-1.5 text-xs text-[var(--t-text-secondary)] hover:border-[var(--t-danger)]/50 hover:text-[var(--t-danger)]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Hold to clear</span>
          </HoldToConfirmButton>
        )}
      </div>

      {logs.length === 0 ? (
        <EmptyBlock
          icon={<Clock className="h-6 w-6" />}
          title="No activity logged yet"
          subtitle="Open a terminal or host session to start recording history."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-[var(--t-border)] bg-[var(--t-surface)]">
          {logs.map((log, i) => (
            <div
              key={log.id}
              className={`flex items-center justify-between gap-4 px-4 py-2.5 text-xs ${
                i > 0 ? "border-t border-[var(--t-border)]" : ""
              }`}
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="rounded bg-[var(--t-accent-soft)] px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-[var(--t-accent)]">
                  {log.protocol}
                </span>
                <div className="min-w-0">
                  <div className="truncate font-medium text-[var(--t-text)]">
                    {log.hostName}{" "}
                    <span className="font-mono font-normal text-[var(--t-text-muted)]">
                      {log.target}
                    </span>
                  </div>
                  <div className="truncate text-[11px] text-[var(--t-text-secondary)]">
                    {log.message}
                  </div>
                </div>
              </div>
              <span className="shrink-0 font-mono text-[10px] text-[var(--t-text-muted)]">
                {new Date(log.createdAt).toLocaleTimeString()}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function EmptyBlock({
  icon,
  title,
  subtitle,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--t-border-strong)] bg-[var(--t-surface)]/50 px-6 py-16 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--t-input-bg)] text-[var(--t-text-secondary)] shadow-xs">
        {icon}
      </div>
      <h3 className="mt-4 text-sm font-semibold text-[var(--t-text)]">{title}</h3>
      <p className="mt-1 max-w-sm text-xs text-[var(--t-text-muted)]">{subtitle}</p>
    </div>
  );
}

export { Plus };
