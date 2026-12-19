import { useState } from "react";
import { X } from "lucide-react";
import {
  DEFAULT_PORTS,
  type CreateHostInput,
  type HostEntry,
  type HostGroup,
  type Protocol,
  type TunnelProfile,
} from "../types";

interface HostModalProps {
  initial?: HostEntry | null;
  groups: HostGroup[];
  tunnels: TunnelProfile[];
  onClose: () => void;
  onSave: (input: CreateHostInput, existingId?: string) => Promise<void>;
}

const PROTOCOLS: { id: Protocol; label: string }[] = [
  { id: "ssh", label: "SSH" },
  { id: "sftp", label: "SFTP" },
  { id: "ftp", label: "FTP / FTPS" },
  { id: "rdp", label: "RDP" },
  { id: "vnc", label: "VNC" },
  { id: "telnet", label: "Telnet" },
  { id: "serial", label: "Serial (COM)" },
  { id: "browser", label: "Browser" },
];

export function HostModal({
  initial,
  groups,
  tunnels,
  onClose,
  onSave,
}: HostModalProps) {
  const [name, setName] = useState(initial?.name ?? "");
  const [protocol, setProtocol] = useState<Protocol>(initial?.protocol ?? "ssh");
  const [hostname, setHostname] = useState(initial?.hostname ?? "");
  const [port, setPort] = useState<number>(initial?.port ?? 22);
  const [username, setUsername] = useState(initial?.username ?? "");
  const [groupId, setGroupId] = useState<string>(initial?.groupId ?? "");
  const [tunnelId, setTunnelId] = useState<string>(initial?.tunnelId ?? "");
  const [tagsRaw, setTagsRaw] = useState((initial?.tags ?? []).join(", "));
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [favorite, setFavorite] = useState(initial?.favorite ?? false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleProtocolChange = (next: Protocol) => {
    setProtocol(next);
    setPort(DEFAULT_PORTS[next]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !hostname.trim()) {
      setError("Name and hostname/address are required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const tags = tagsRaw
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      await onSave(
        {
          name: name.trim(),
          protocol,
          hostname: hostname.trim(),
          port: Number(port) || 0,
          username: username.trim(),
          groupId: groupId || null,
          tunnelId: tunnelId || null,
          tags,
          notes,
          favorite,
        },
        initial?.id,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg rounded-2xl border border-[#283148] bg-[#141824] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#283148] px-5 py-4">
          <h2 className="text-base font-semibold text-[#e6eaf5]">
            {initial ? "Edit Host" : "New Host"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[#8c96b2] hover:bg-[#21283c] hover:text-[#e6eaf5]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4 text-sm">
          {error && (
            <div className="rounded-lg border border-[#ef5350]/40 bg-[#ef5350]/10 px-3 py-2 text-xs text-[#ff8787]">
              {error}
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <label className="col-span-2 block">
              <span className="mb-1 block text-xs font-medium text-[#8c96b2]">Label</span>
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="prod-eu-1"
                className="w-full rounded-lg border border-[#283148] bg-[#0e111a] px-3 py-2 text-[#e6eaf5] outline-none focus:border-[#00b894]"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-[#8c96b2]">Protocol</span>
              <select
                value={protocol}
                onChange={(e) => handleProtocolChange(e.target.value as Protocol)}
                className="w-full rounded-lg border border-[#283148] bg-[#0e111a] px-2.5 py-2 text-[#e6eaf5] outline-none focus:border-[#00b894]"
              >
                {PROTOCOLS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-4 gap-3">
            <label className="col-span-3 block">
              <span className="mb-1 block text-xs font-medium text-[#8c96b2]">
                Address / Hostname
              </span>
              <input
                value={hostname}
                onChange={(e) => setHostname(e.target.value)}
                placeholder="10.0.0.12 or ssh.example.com"
                className="w-full rounded-lg border border-[#283148] bg-[#0e111a] px-3 py-2 font-mono text-xs text-[#e6eaf5] outline-none focus:border-[#00b894]"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-[#8c96b2]">Port</span>
              <input
                type="number"
                value={port}
                onChange={(e) => setPort(Number(e.target.value))}
                className="w-full rounded-lg border border-[#283148] bg-[#0e111a] px-3 py-2 font-mono text-xs text-[#e6eaf5] outline-none focus:border-[#00b894]"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-[#8c96b2]">Username</span>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="root / ubuntu / admin"
                className="w-full rounded-lg border border-[#283148] bg-[#0e111a] px-3 py-2 text-[#e6eaf5] outline-none focus:border-[#00b894]"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-[#8c96b2]">Group</span>
              <select
                value={groupId}
                onChange={(e) => setGroupId(e.target.value)}
                className="w-full rounded-lg border border-[#283148] bg-[#0e111a] px-2.5 py-2 text-[#e6eaf5] outline-none focus:border-[#00b894]"
              >
                <option value="">No group</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-[#8c96b2]">
                Cloudflare Tunnel
              </span>
              <select
                value={tunnelId}
                onChange={(e) => setTunnelId(e.target.value)}
                className="w-full rounded-lg border border-[#283148] bg-[#0e111a] px-2.5 py-2 text-[#e6eaf5] outline-none focus:border-[#00b894]"
              >
                <option value="">Direct connection</option>
                {tunnels.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.mode.toUpperCase()} :{t.localPort})
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-[#8c96b2]">
                Tags (comma separated)
              </span>
              <input
                value={tagsRaw}
                onChange={(e) => setTagsRaw(e.target.value)}
                placeholder="prod, docker, homelab"
                className="w-full rounded-lg border border-[#283148] bg-[#0e111a] px-3 py-2 text-[#e6eaf5] outline-none focus:border-[#00b894]"
              />
            </label>
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-[#8c96b2]">Notes</span>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional notes..."
              className="w-full resize-none rounded-lg border border-[#283148] bg-[#0e111a] px-3 py-2 text-[#e6eaf5] outline-none focus:border-[#00b894]"
            />
          </label>

          <label className="flex items-center gap-2 text-xs text-[#c7cee0]">
            <input
              type="checkbox"
              checked={favorite}
              onChange={(e) => setFavorite(e.target.checked)}
              className="accent-[#00b894]"
            />
            Pin to favorites
          </label>
        </div>

        <div className="flex justify-end gap-2 border-t border-[#283148] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#283148] px-4 py-1.5 text-xs font-medium text-[#8c96b2] hover:bg-[#21283c] hover:text-[#e6eaf5]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-[#00b894] px-4 py-1.5 text-xs font-semibold text-[#0b1416] hover:bg-[#00d1a8] disabled:opacity-50"
          >
            {saving ? "Saving..." : initial ? "Save Changes" : "Add Host"}
          </button>
        </div>
      </form>
    </div>
  );
}
