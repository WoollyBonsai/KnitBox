import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Cloud,
  FolderSync,
  Globe,
  HardDrive,
  Monitor,
  Pencil,
  Plus,
  RefreshCw,
  ScrollText,
  Search,
  Server,
  Settings,
  Shield,
  ShieldCheck,
  Star,
  Terminal as TerminalIcon,
  Trash2,
  X,
} from "lucide-react";
import { api } from "./api";
import { HostModal } from "./components/HostModal";
import { TerminalView } from "./components/TerminalView";
import { TermsView } from "./components/TermsView";
import { TERMS_VERSION } from "./data/termsContent";
import type {
  AppInfo,
  CloudflareStatus,
  CreateHostInput,
  HostEntry,
  HostGroup,
  NavSection,
  Protocol,
  TerminalTab,
  TunnelProfile,
} from "./types";

const PROTOCOL_STYLE: Record<Protocol, string> = {
  ssh: "bg-[#00b894]/15 text-[#00d1a8] border-[#00b894]/30",
  sftp: "bg-[#5b6cff]/15 text-[#8ea0ff] border-[#5b6cff]/30",
  ftp: "bg-[#5b6cff]/15 text-[#8ea0ff] border-[#5b6cff]/30",
  rdp: "bg-[#38bdf8]/15 text-[#7dd3fc] border-[#38bdf8]/30",
  vnc: "bg-[#a855f7]/15 text-[#d8b4fe] border-[#a855f7]/30",
  telnet: "bg-[#f5b942]/15 text-[#ffd166] border-[#f5b942]/30",
  serial: "bg-[#f5b942]/15 text-[#ffd166] border-[#f5b942]/30",
  browser: "bg-[#22d3ee]/15 text-[#67e8f9] border-[#22d3ee]/30",
  local: "bg-[#64748b]/20 text-[#cbd5e1] border-[#64748b]/30",
};

export default function App() {
  const [nav, setNav] = useState<NavSection>("hosts");
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [groups, setGroups] = useState<HostGroup[]>([]);
  const [hosts, setHosts] = useState<HostEntry[]>([]);
  const [tunnels, setTunnels] = useState<TunnelProfile[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [cfStatus, setCfStatus] = useState<CloudflareStatus | null>(null);
  const [warpBusy, setWarpBusy] = useState(false);
  const [warpError, setWarpError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [selectedGroup, setSelectedGroup] = useState<string>("all");
  const [hostModalOpen, setHostModalOpen] = useState(false);
  const [editingHost, setEditingHost] = useState<HostEntry | null>(null);
  const [newGroupName, setNewGroupName] = useState("");
  const [showGroupInput, setShowGroupInput] = useState(false);

  const [tabs, setTabs] = useState<TerminalTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>("__home__");

  const [tunnelForm, setTunnelForm] = useState({
    name: "",
    mode: "tcp" as TunnelProfile["mode"],
    hostname: "",
    localPort: 2222,
    autoStart: true,
    notes: "",
  });

  const [bootLoaded, setBootLoaded] = useState(false);

  const refreshCloudflare = useCallback(async () => {
    try {
      const status = await api.getCloudflareStatus();
      setCfStatus(status);
      setWarpError(null);
    } catch (err) {
      setWarpError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    const boot = async () => {
      try {
        const [info, g, h, t, s] = await Promise.all([
          api.getAppInfo(),
          api.listGroups(),
          api.listHosts(),
          api.listTunnels(),
          api.getSettings(),
        ]);
        setAppInfo(info);
        setGroups(g);
        setHosts(h);
        setTunnels(t);
        setSettings(s);
      } finally {
        setBootLoaded(true);
      }
      void refreshCloudflare();
    };
    void boot();
  }, [refreshCloudflare]);

  const acceptedTerms = settings["terms_accepted_version"] ?? null;
  const needsTermsModal = bootLoaded && acceptedTerms !== TERMS_VERSION;

  const handleAcceptTerms = async () => {
    await api.setSetting("terms_accepted_version", TERMS_VERSION);
    setSettings((prev) => ({ ...prev, terms_accepted_version: TERMS_VERSION }));
  };

  const openLocalShell = (label: string, command: string) => {
    const id = `pty-${crypto.randomUUID()}`;
    setTabs((prev) => [
      ...prev,
      { id, title: label, kind: "local-pty", shellCommand: command, protocol: "local" },
    ]);
    setActiveTabId(id);
  };

  const openHostTab = (host: HostEntry) => {
    if (host.protocol === "local") {
      openLocalShell(host.name, host.hostname || "powershell.exe");
      return;
    }
    const id = `host-${crypto.randomUUID()}`;
    setTabs((prev) => [
      ...prev,
      {
        id,
        title: host.name,
        kind: "placeholder",
        protocol: host.protocol,
        subtitle: `${host.username ? `${host.username}@` : ""}${host.hostname}:${host.port}`,
        host,
      },
    ]);
    setActiveTabId(id);
  };

  const closeTab = (id: string) => {
    setTabs((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (activeTabId === id) {
        setActiveTabId(next.length > 0 ? next[next.length - 1].id : "__home__");
      }
      return next;
    });
  };

  const handleSaveHost = async (input: CreateHostInput, existingId?: string) => {
    if (existingId) {
      const updated = await api.updateHost(existingId, input);
      setHosts((prev) => prev.map((h) => (h.id === existingId ? updated : h)));
    } else {
      const created = await api.createHost(input);
      setHosts((prev) => [created, ...prev]);
    }
  };

  const handleDeleteHost = async (id: string) => {
    await api.deleteHost(id);
    setHosts((prev) => prev.filter((h) => h.id !== id));
  };

  const handleToggleFavorite = async (host: HostEntry) => {
    const updated = await api.updateHost(host.id, {
      name: host.name,
      protocol: host.protocol,
      hostname: host.hostname,
      port: host.port,
      username: host.username,
      groupId: host.groupId,
      tags: host.tags,
      tunnelId: host.tunnelId,
      notes: host.notes,
      favorite: !host.favorite,
    });
    setHosts((prev) => prev.map((h) => (h.id === host.id ? updated : h)));
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    const palette = ["#00b894", "#5b6cff", "#38bdf8", "#a855f7", "#f5b942"];
    const color = palette[groups.length % palette.length];
    const created = await api.createGroup(newGroupName.trim(), color);
    setGroups((prev) => [...prev, created]);
    setNewGroupName("");
    setShowGroupInput(false);
  };

  const handleCreateTunnel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tunnelForm.name.trim() || !tunnelForm.hostname.trim()) return;
    const created = await api.createTunnel(tunnelForm);
    setTunnels((prev) => [...prev, created]);
    setTunnelForm({
      name: "",
      mode: "tcp",
      hostname: "",
      localPort: 2222,
      autoStart: true,
      notes: "",
    });
  };

  const handleDeleteTunnel = async (id: string) => {
    await api.deleteTunnel(id);
    setTunnels((prev) => prev.filter((t) => t.id !== id));
  };

  const handleToggleWarp = async () => {
    if (!cfStatus?.warpFound || warpBusy) return;
    setWarpBusy(true);
    setWarpError(null);
    try {
      const next = await api.toggleWarp(!cfStatus.warpConnected);
      setCfStatus(next);
    } catch (err) {
      setWarpError(err instanceof Error ? err.message : String(err));
    } finally {
      setWarpBusy(false);
    }
  };

  const filteredHosts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return hosts.filter((h) => {
      if (selectedGroup === "favorites" && !h.favorite) return false;
      if (
        selectedGroup !== "all" &&
        selectedGroup !== "favorites" &&
        h.groupId !== selectedGroup
      ) {
        return false;
      }
      if (!q) return true;
      return (
        h.name.toLowerCase().includes(q) ||
        h.hostname.toLowerCase().includes(q) ||
        h.protocol.toLowerCase().includes(q) ||
        h.username.toLowerCase().includes(q) ||
        h.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [hosts, search, selectedGroup]);

  const navItems: { id: NavSection; label: string; icon: React.ReactNode }[] = [
    { id: "hosts", label: "Hosts", icon: <Server className="h-[18px] w-[18px]" /> },
    { id: "tunnels", label: "Cloudflare", icon: <Cloud className="h-[18px] w-[18px]" /> },
    { id: "sftp", label: "SFTP / FTP", icon: <FolderSync className="h-[18px] w-[18px]" /> },
    { id: "browser", label: "Browser", icon: <Globe className="h-[18px] w-[18px]" /> },
    { id: "x11", label: "X11", icon: <Monitor className="h-[18px] w-[18px]" /> },
  ];

  const defaultShell = appInfo?.availableShells[0];

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#0e111a] text-[#e6eaf5]">
      {/* Slim Termius-style Navigation Rail */}
      <aside className="flex w-[66px] shrink-0 flex-col items-center border-r border-[#283148] bg-[#141824] py-3">
        <div
          title="KnitBox — GPL-3.0"
          className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#1f2c4a] to-[#2e3f6e] font-mono text-sm font-bold text-[#4fd1c5] ring-1 ring-[#3d5285]"
        >
          &gt;_
        </div>

        <nav className="flex flex-1 flex-col items-center gap-1.5">
          {navItems.map((item) => {
            const isActive = activeTabId === "__home__" && nav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                title={item.label}
                onClick={() => {
                  setNav(item.id);
                  setActiveTabId("__home__");
                }}
                className={`group flex h-10 w-10 items-center justify-center rounded-xl transition ${
                  isActive
                    ? "bg-[#00b894]/20 text-[#00d1a8] ring-1 ring-[#00b894]/40"
                    : "text-[#7d88a8] hover:bg-[#21283c] hover:text-[#e6eaf5]"
                }`}
              >
                {item.icon}
              </button>
            );
          })}
        </nav>

        <div className="flex flex-col items-center gap-2 pt-2">
          <button
            type="button"
            title={
              cfStatus?.warpFound
                ? `WARP: ${cfStatus.warpConnected ? "Connected" : "Disconnected"} (click to toggle)`
                : "WARP not installed"
            }
            onClick={() => void handleToggleWarp()}
            disabled={!cfStatus?.warpFound || warpBusy}
            className={`relative flex h-9 w-9 items-center justify-center rounded-xl border transition ${
              cfStatus?.warpConnected
                ? "border-[#00b894]/50 bg-[#00b894]/15 text-[#00d1a8]"
                : "border-[#283148] bg-[#1a2030] text-[#7d88a8] hover:text-[#e6eaf5]"
            } disabled:opacity-50`}
          >
            {cfStatus?.warpConnected ? (
              <ShieldCheck className="h-4 w-4" />
            ) : (
              <Shield className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            title="Terms & Conditions"
            onClick={() => {
              setNav("terms");
              setActiveTabId("__home__");
            }}
            className={`flex h-9 w-9 items-center justify-center rounded-xl transition ${
              activeTabId === "__home__" && nav === "terms"
                ? "bg-[#5b6cff]/20 text-[#8ea0ff]"
                : "text-[#7d88a8] hover:bg-[#21283c] hover:text-[#e6eaf5]"
            }`}
          >
            <ScrollText className="h-4 w-4" />
          </button>

          <button
            type="button"
            title="Settings"
            onClick={() => {
              setNav("settings");
              setActiveTabId("__home__");
            }}
            className={`flex h-9 w-9 items-center justify-center rounded-xl transition ${
              activeTabId === "__home__" && nav === "settings"
                ? "bg-[#5b6cff]/20 text-[#8ea0ff]"
                : "text-[#7d88a8] hover:bg-[#21283c] hover:text-[#e6eaf5]"
            }`}
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </aside>

      {/* Main Column: Tab Bar + Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Tab Strip */}
        <header className="flex h-11 shrink-0 items-center gap-1 border-b border-[#283148] bg-[#141824] px-2">
          <button
            type="button"
            onClick={() => setActiveTabId("__home__")}
            className={`flex h-8 items-center gap-2 rounded-lg px-3 text-xs font-medium transition ${
              activeTabId === "__home__"
                ? "bg-[#21283c] text-[#e6eaf5]"
                : "text-[#8c96b2] hover:bg-[#1a2030] hover:text-[#e6eaf5]"
            }`}
          >
            <HardDrive className="h-3.5 w-3.5 text-[#00d1a8]" />
            <span>Vault</span>
          </button>

          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
            {tabs.map((tab) => {
              const isActive = activeTabId === tab.id;
              return (
                <div
                  key={tab.id}
                  onClick={() => setActiveTabId(tab.id)}
                  className={`group flex h-8 max-w-[200px] shrink-0 cursor-pointer items-center gap-2 rounded-lg px-3 text-xs transition ${
                    isActive
                      ? "bg-[#0e111a] text-[#e6eaf5] ring-1 ring-[#283148]"
                      : "text-[#8c96b2] hover:bg-[#1a2030] hover:text-[#e6eaf5]"
                  }`}
                >
                  <TerminalIcon className="h-3.5 w-3.5 shrink-0 text-[#4fd1c5]" />
                  <span className="truncate">{tab.title}</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(tab.id);
                    }}
                    className="ml-auto rounded p-0.5 text-[#6b7694] hover:bg-[#283148] hover:text-[#e6eaf5]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>

          {defaultShell && (
            <button
              type="button"
              onClick={() => openLocalShell(defaultShell.label, defaultShell.command)}
              title="Open Local Terminal"
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[#00b894]/15 px-2.5 text-xs font-medium text-[#00d1a8] hover:bg-[#00b894]/25"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Local</span>
            </button>
          )}
        </header>

        {/* Active Area */}
        <main className="relative min-h-0 flex-1 overflow-hidden">
          {/* Keep PTY terminals mounted so state persists across tab switches */}
          {tabs.map((tab) => {
            const isActive = activeTabId === tab.id;
            return (
              <div
                key={tab.id}
                className={isActive ? "absolute inset-0 flex flex-col" : "hidden"}
              >
                {tab.kind === "local-pty" && tab.shellCommand ? (
                  <TerminalView shellCommand={tab.shellCommand} active={isActive} />
                ) : (
                  <div className="flex h-full items-center justify-center bg-[#0e111a] p-8">
                    <div className="max-w-md rounded-2xl border border-[#283148] bg-[#141824] p-6 text-center">
                      <span
                        className={`inline-block rounded-md border px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase ${
                          PROTOCOL_STYLE[tab.protocol]
                        }`}
                      >
                        {tab.protocol}
                      </span>
                      <h3 className="mt-3 text-base font-semibold text-[#e6eaf5]">
                        {tab.title}
                      </h3>
                      <p className="mt-1 font-mono text-xs text-[#8c96b2]">
                        {tab.subtitle}
                      </p>
                      <p className="mt-4 text-xs leading-relaxed text-[#9ca7c4]">
                        Native Rust protocol driver for{" "}
                        <span className="font-semibold text-[#e6eaf5]">
                          {tab.protocol.toUpperCase()}
                        </span>{" "}
                        is scheduled for the next milestone (
                        {tab.protocol === "rdp"
                          ? "IronRDP"
                          : tab.protocol === "ssh" || tab.protocol === "sftp"
                            ? "russh / russh-sftp"
                            : tab.protocol === "ftp"
                              ? "suppaftp"
                              : tab.protocol === "browser"
                                ? "embedded WebView2 child view"
                                : "pure-Rust client"}
                        ).
                      </p>
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {/* Home / Vault Workspace */}
          {activeTabId === "__home__" && (
            <div className="h-full overflow-hidden">
              {nav === "hosts" && (
                <div className="flex h-full">
                  {/* Groups Sidebar */}
                  <div className="flex w-56 shrink-0 flex-col border-r border-[#283148] bg-[#121622] p-3">
                    <div className="mb-2 flex items-center justify-between px-2">
                      <span className="text-[11px] font-semibold tracking-wider text-[#6e7999] uppercase">
                        Groups
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowGroupInput((v) => !v)}
                        className="rounded p-0.5 text-[#8c96b2] hover:bg-[#21283c] hover:text-[#e6eaf5]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {showGroupInput && (
                      <form onSubmit={handleCreateGroup} className="mb-2 flex gap-1 px-1">
                        <input
                          autoFocus
                          value={newGroupName}
                          onChange={(e) => setNewGroupName(e.target.value)}
                          placeholder="Group name"
                          className="min-w-0 flex-1 rounded-md border border-[#283148] bg-[#0e111a] px-2 py-1 text-xs text-[#e6eaf5] outline-none focus:border-[#00b894]"
                        />
                        <button
                          type="submit"
                          className="rounded-md bg-[#00b894] px-2 text-xs font-semibold text-[#0b1416]"
                        >
                          Add
                        </button>
                      </form>
                    )}

                    <div className="space-y-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setSelectedGroup("all")}
                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 ${
                          selectedGroup === "all"
                            ? "bg-[#21283c] text-[#e6eaf5]"
                            : "text-[#8c96b2] hover:bg-[#1a2030]"
                        }`}
                      >
                        <span>All Hosts</span>
                        <span className="text-[11px] text-[#6e7999]">{hosts.length}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedGroup("favorites")}
                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 ${
                          selectedGroup === "favorites"
                            ? "bg-[#21283c] text-[#e6eaf5]"
                            : "text-[#8c96b2] hover:bg-[#1a2030]"
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          <Star className="h-3 w-3 text-[#f5b942]" />
                          Favorites
                        </span>
                        <span className="text-[11px] text-[#6e7999]">
                          {hosts.filter((h) => h.favorite).length}
                        </span>
                      </button>

                      {groups.map((g) => (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => setSelectedGroup(g.id)}
                          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 ${
                            selectedGroup === g.id
                              ? "bg-[#21283c] text-[#e6eaf5]"
                              : "text-[#8c96b2] hover:bg-[#1a2030]"
                          }`}
                        >
                          <span className="flex items-center gap-2 truncate">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: g.color }}
                            />
                            <span className="truncate">{g.name}</span>
                          </span>
                          <span className="text-[11px] text-[#6e7999]">
                            {hosts.filter((h) => h.groupId === g.id).length}
                          </span>
                        </button>
                      ))}
                    </div>

                    <div className="mt-auto border-t border-[#283148] pt-3">
                      <span className="mb-1.5 block px-2 text-[11px] font-semibold tracking-wider text-[#6e7999] uppercase">
                        Local Shells
                      </span>
                      <div className="space-y-1">
                        {appInfo?.availableShells.map((sh) => (
                          <button
                            key={sh.id}
                            type="button"
                            onClick={() => openLocalShell(sh.label, sh.command)}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[#9ca7c4] hover:bg-[#1a2030] hover:text-[#e6eaf5]"
                          >
                            <TerminalIcon className="h-3.5 w-3.5 text-[#4fd1c5]" />
                            <span>{sh.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Hosts Content */}
                  <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
                    <div className="flex items-center gap-3 border-b border-[#283148] bg-[#141824]/50 px-5 py-3">
                      <div className="relative flex-1">
                        <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#6e7999]" />
                        <input
                          value={search}
                          onChange={(e) => setSearch(e.target.value)}
                          placeholder="Search hosts, addresses, tags, protocols..."
                          className="w-full rounded-xl border border-[#283148] bg-[#0e111a] py-2 pr-3 pl-9 text-xs text-[#e6eaf5] outline-none focus:border-[#00b894]"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingHost(null);
                          setHostModalOpen(true);
                        }}
                        className="flex shrink-0 items-center gap-1.5 rounded-xl bg-[#00b894] px-3.5 py-2 text-xs font-semibold text-[#0b1416] hover:bg-[#00d1a8]"
                      >
                        <Plus className="h-4 w-4" />
                        <span>New Host</span>
                      </button>
                    </div>

                    <div className="flex-1 overflow-y-auto p-5">
                      {filteredHosts.length === 0 ? (
                        <div className="flex h-full flex-col items-center justify-center text-center">
                          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#283148] bg-[#1a2030] text-[#4fd1c5]">
                            <Server className="h-6 w-6" />
                          </div>
                          <h3 className="mt-4 text-sm font-semibold text-[#e6eaf5]">
                            {hosts.length === 0
                              ? "Your KnitBox vault is empty"
                              : "No matching hosts"}
                          </h3>
                          <p className="mt-1 max-w-sm text-xs text-[#8c96b2]">
                            Add an SSH, RDP, VNC, SFTP, FTP, Telnet, Serial, or Browser
                            endpoint — or launch a local PowerShell / CMD / WSL terminal
                            from the left panel.
                          </p>
                          {hosts.length === 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingHost(null);
                                setHostModalOpen(true);
                              }}
                              className="mt-4 flex items-center gap-1.5 rounded-xl bg-[#5b6cff] px-4 py-2 text-xs font-semibold text-white hover:bg-[#6e7dff]"
                            >
                              <Plus className="h-4 w-4" />
                              Add Your First Host
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          {filteredHosts.map((host) => (
                            <div
                              key={host.id}
                              onDoubleClick={() => openHostTab(host)}
                              className="group flex cursor-pointer flex-col rounded-xl border border-[#283148] bg-[#141824] p-4 transition hover:border-[#3d4b70] hover:bg-[#1a2030]"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span
                                  className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                                    PROTOCOL_STYLE[host.protocol]
                                  }`}
                                >
                                  {host.protocol}
                                </span>
                                <div className="flex items-center gap-1 opacity-75 group-hover:opacity-100">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleToggleFavorite(host);
                                    }}
                                    className="rounded p-1 hover:bg-[#283148]"
                                  >
                                    <Star
                                      className={`h-3.5 w-3.5 ${
                                        host.favorite
                                          ? "fill-[#f5b942] text-[#f5b942]"
                                          : "text-[#6e7999]"
                                      }`}
                                    />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setEditingHost(host);
                                      setHostModalOpen(true);
                                    }}
                                    className="rounded p-1 text-[#6e7999] hover:bg-[#283148] hover:text-[#e6eaf5]"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleDeleteHost(host.id);
                                    }}
                                    className="rounded p-1 text-[#6e7999] hover:bg-[#ef5350]/20 hover:text-[#ff8787]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>

                              <h3 className="mt-3 truncate text-sm font-semibold text-[#e6eaf5]">
                                {host.name}
                              </h3>
                              <p className="mt-0.5 truncate font-mono text-[11px] text-[#8c96b2]">
                                {host.username ? `${host.username}@` : ""}
                                {host.hostname}
                                {host.port ? `:${host.port}` : ""}
                              </p>

                              {host.tags.length > 0 && (
                                <div className="mt-3 flex flex-wrap gap-1">
                                  {host.tags.map((tag) => (
                                    <span
                                      key={tag}
                                      className="rounded bg-[#21283c] px-1.5 py-0.5 text-[10px] text-[#9ca7c4]"
                                    >
                                      #{tag}
                                    </span>
                                  ))}
                                </div>
                              )}

                              <button
                                type="button"
                                onClick={() => openHostTab(host)}
                                className="mt-4 w-full rounded-lg border border-[#283148] bg-[#0e111a] py-1.5 text-xs font-medium text-[#00d1a8] transition hover:border-[#00b894]/50 hover:bg-[#00b894]/10"
                              >
                                Connect
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {nav === "tunnels" && (
                <div className="h-full overflow-y-auto p-6">
                  <div className="mx-auto max-w-4xl space-y-5">
                    <div className="flex items-center justify-between">
                      <div>
                        <h1 className="text-lg font-bold text-[#e6eaf5]">
                          Cloudflare Tunnels &amp; WARP
                        </h1>
                        <p className="text-xs text-[#8c96b2]">
                          Manage `cloudflared access tcp/udp/http` profiles and toggle
                          Cloudflare WARP directly from KnitBox.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void refreshCloudflare()}
                        className="flex items-center gap-1.5 rounded-lg border border-[#283148] bg-[#141824] px-3 py-1.5 text-xs text-[#9ca7c4] hover:bg-[#21283c] hover:text-[#e6eaf5]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Refresh
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      {/* WARP Card */}
                      <div className="rounded-2xl border border-[#283148] bg-[#141824] p-5">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2.5">
                            <div
                              className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                                cfStatus?.warpConnected
                                  ? "bg-[#00b894]/20 text-[#00d1a8]"
                                  : "bg-[#21283c] text-[#8c96b2]"
                              }`}
                            >
                              {cfStatus?.warpConnected ? (
                                <ShieldCheck className="h-5 w-5" />
                              ) : (
                                <Shield className="h-5 w-5" />
                              )}
                            </div>
                            <div>
                              <h2 className="text-sm font-semibold text-[#e6eaf5]">
                                Cloudflare WARP
                              </h2>
                              <p className="text-[11px] text-[#8c96b2]">
                                {cfStatus?.warpStatusText ?? "Checking..."}
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={!cfStatus?.warpFound || warpBusy}
                            onClick={() => void handleToggleWarp()}
                            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                              cfStatus?.warpConnected
                                ? "bg-[#ef5350]/20 text-[#ff8787] hover:bg-[#ef5350]/30"
                                : "bg-[#00b894] text-[#0b1416] hover:bg-[#00d1a8]"
                            }`}
                          >
                            {warpBusy
                              ? "..."
                              : cfStatus?.warpConnected
                                ? "Disconnect"
                                : "Connect"}
                          </button>
                        </div>
                        {warpError && (
                          <p className="mt-3 rounded-lg bg-[#ef5350]/10 px-3 py-2 text-[11px] text-[#ff8787]">
                            {warpError}
                          </p>
                        )}
                        <p className="mt-3 font-mono text-[10px] text-[#6e7999]">
                          {cfStatus?.warpPath ?? "warp-cli not detected on system"}
                        </p>
                      </div>

                      {/* cloudflared Card */}
                      <div className="rounded-2xl border border-[#283148] bg-[#141824] p-5">
                        <div className="flex items-center gap-2.5">
                          <div
                            className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                              cfStatus?.cloudflaredFound
                                ? "bg-[#5b6cff]/20 text-[#8ea0ff]"
                                : "bg-[#21283c] text-[#8c96b2]"
                            }`}
                          >
                            <Cloud className="h-5 w-5" />
                          </div>
                          <div>
                            <h2 className="text-sm font-semibold text-[#e6eaf5]">
                              cloudflared Engine
                            </h2>
                            <p className="text-[11px] text-[#8c96b2]">
                              {cfStatus?.cloudflaredFound
                                ? cfStatus.cloudflaredVersion ?? "Detected"
                                : "Not found"}
                            </p>
                          </div>
                        </div>
                        <p className="mt-3 font-mono text-[10px] text-[#6e7999]">
                          {cfStatus?.cloudflaredPath ??
                            "Drop cloudflared.exe into binaries/ or install system-wide"}
                        </p>
                      </div>
                    </div>

                    {/* Tunnel Profile Form */}
                    <form
                      onSubmit={handleCreateTunnel}
                      className="rounded-2xl border border-[#283148] bg-[#141824] p-5"
                    >
                      <h3 className="mb-3 text-sm font-semibold text-[#e6eaf5]">
                        New Tunnel Profile
                      </h3>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
                        <input
                          value={tunnelForm.name}
                          onChange={(e) =>
                            setTunnelForm((f) => ({ ...f, name: e.target.value }))
                          }
                          placeholder="Profile name"
                          className="rounded-lg border border-[#283148] bg-[#0e111a] px-3 py-2 text-xs text-[#e6eaf5] outline-none focus:border-[#00b894]"
                        />
                        <select
                          value={tunnelForm.mode}
                          onChange={(e) =>
                            setTunnelForm((f) => ({
                              ...f,
                              mode: e.target.value as TunnelProfile["mode"],
                            }))
                          }
                          className="rounded-lg border border-[#283148] bg-[#0e111a] px-2.5 py-2 text-xs text-[#e6eaf5] outline-none focus:border-[#00b894]"
                        >
                          <option value="tcp">TCP</option>
                          <option value="udp">UDP</option>
                          <option value="http">HTTP</option>
                          <option value="ssh">SSH</option>
                          <option value="rdp">RDP</option>
                        </select>
                        <input
                          value={tunnelForm.hostname}
                          onChange={(e) =>
                            setTunnelForm((f) => ({ ...f, hostname: e.target.value }))
                          }
                          placeholder="ssh.example.com"
                          className="sm:col-span-2 rounded-lg border border-[#283148] bg-[#0e111a] px-3 py-2 font-mono text-xs text-[#e6eaf5] outline-none focus:border-[#00b894]"
                        />
                        <input
                          type="number"
                          value={tunnelForm.localPort}
                          onChange={(e) =>
                            setTunnelForm((f) => ({
                              ...f,
                              localPort: Number(e.target.value),
                            }))
                          }
                          placeholder="Port"
                          className="rounded-lg border border-[#283148] bg-[#0e111a] px-3 py-2 font-mono text-xs text-[#e6eaf5] outline-none focus:border-[#00b894]"
                        />
                      </div>
                      <div className="mt-3 flex items-center justify-between">
                        <label className="flex items-center gap-2 text-xs text-[#9ca7c4]">
                          <input
                            type="checkbox"
                            checked={tunnelForm.autoStart}
                            onChange={(e) =>
                              setTunnelForm((f) => ({
                                ...f,
                                autoStart: e.target.checked,
                              }))
                            }
                            className="accent-[#00b894]"
                          />
                          Auto-start when connecting linked host
                        </label>
                        <button
                          type="submit"
                          className="rounded-lg bg-[#00b894] px-4 py-1.5 text-xs font-semibold text-[#0b1416] hover:bg-[#00d1a8]"
                        >
                          Save Tunnel
                        </button>
                      </div>
                    </form>

                    {/* Saved Tunnels */}
                    <div className="space-y-2">
                      {tunnels.map((t) => (
                        <div
                          key={t.id}
                          className="flex items-center justify-between rounded-xl border border-[#283148] bg-[#141824] px-4 py-3 text-xs"
                        >
                          <div className="flex items-center gap-3">
                            <span className="rounded bg-[#5b6cff]/20 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-[#8ea0ff]">
                              {t.mode}
                            </span>
                            <div>
                              <div className="font-semibold text-[#e6eaf5]">{t.name}</div>
                              <div className="font-mono text-[11px] text-[#8c96b2]">
                                {t.hostname} &rarr; 127.0.0.1:{t.localPort}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleDeleteTunnel(t.id)}
                            className="rounded-lg p-1.5 text-[#6e7999] hover:bg-[#ef5350]/20 hover:text-[#ff8787]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {(nav === "sftp" || nav === "browser" || nav === "x11") && (
                <div className="flex h-full items-center justify-center p-8">
                  <div className="max-w-md rounded-2xl border border-[#283148] bg-[#141824] p-7 text-center">
                    <h2 className="text-base font-semibold text-[#e6eaf5]">
                      {nav === "sftp"
                        ? "Dual-Pane SFTP / FTP / FTPS"
                        : nav === "browser"
                          ? "Integrated WebView2 Browser"
                          : "X11 Server & Forwarding"}
                    </h2>
                    <p className="mt-2 text-xs leading-relaxed text-[#8c96b2]">
                      {nav === "sftp"
                        ? "Wired with native Rust crates (russh-sftp + suppaftp) in Phase 4 — dual-pane local/remote browser with transfer queue and permissions editor."
                        : nav === "browser"
                          ? "Native child WebView2 tabs wired inside the workspace in Phase 5 (avoids iframe X-Frame-Options/CSP blocks)."
                          : "SSH X11 forwarding integration scheduled for Phase 5."}
                    </p>
                  </div>
                </div>
              )}

              {nav === "terms" && (
                <TermsView
                  acceptedVersion={acceptedTerms}
                  onAccept={handleAcceptTerms}
                />
              )}

              {nav === "settings" && (
                <div className="h-full overflow-y-auto p-6">
                  <div className="mx-auto max-w-2xl space-y-4">
                    <h1 className="text-lg font-bold text-[#e6eaf5]">
                      Settings &amp; Persistence
                    </h1>
                    <div className="rounded-2xl border border-[#283148] bg-[#141824] p-5 text-xs">
                      <dl className="space-y-3">
                        <div className="flex justify-between gap-4">
                          <dt className="text-[#8c96b2]">Version</dt>
                          <dd className="font-mono text-[#e6eaf5]">
                            {appInfo?.version ?? "0.1.0"}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-4">
                          <dt className="text-[#8c96b2]">Platform</dt>
                          <dd className="font-mono text-[#e6eaf5]">
                            {appInfo ? `${appInfo.os} / ${appInfo.arch}` : "..."}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-4">
                          <dt className="text-[#8c96b2]">Persistent Data Dir</dt>
                          <dd className="truncate font-mono text-[#00d1a8]">
                            {appInfo?.dataDir ?? "..."}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-4">
                          <dt className="text-[#8c96b2]">Vault Database</dt>
                          <dd className="truncate font-mono text-[#9ca7c4]">
                            {appInfo?.dbPath ?? "..."}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-4">
                          <dt className="text-[#8c96b2]">License</dt>
                          <dd className="font-mono text-[#e6eaf5]">GPL-3.0</dd>
                        </div>
                      </dl>
                      <p className="mt-4 border-t border-[#283148] pt-3 leading-relaxed text-[#8c96b2]">
                        All hosts, groups, tunnels, and settings live outside the install
                        directory. SQLite automatically creates a timestamped backup in{" "}
                        <span className="font-mono text-[#e6eaf5]">backups/</span> before
                        every schema migration so updates never lose data.
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {hostModalOpen && (
        <HostModal
          initial={editingHost}
          groups={groups}
          tunnels={tunnels}
          onClose={() => {
            setHostModalOpen(false);
            setEditingHost(null);
          }}
          onSave={handleSaveHost}
        />
      )}

      {needsTermsModal && (
        <TermsView
          acceptedVersion={acceptedTerms}
          onAccept={handleAcceptTerms}
          asModal
        />
      )}
    </div>
  );
}
