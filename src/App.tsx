import { useCallback, useEffect, useMemo, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRightLeft,
  Box,
  ChevronDown,
  Clock,
  CloudOff,
  Code2,
  Fingerprint,
  Folder,
  Globe,
  KeyRound,
  LayoutGrid,
  List,
  Menu,
  Minus,
  Monitor,
  Moon,
  Pencil,
  Plus,
  ScrollText,
  Server,
  Settings,
  Square,
  Sun,
  Tag,
  Trash2,
  Usb,
  X,
} from "lucide-react";
import { api } from "./api";
import { HostDrawer } from "./components/HostDrawer";
import { SshView } from "./components/SshView";
import { TerminalView } from "./components/TerminalView";
import { TermsView } from "./components/TermsView";
import {
  KeychainView,
  KnownHostsView,
  LogsView,
  PortForwardingView,
  SnippetsView,
} from "./components/VaultViews";
import {
  CloudflareIcon,
  ProtocolIcon,
  ShellIcon,
  WarpBadgeIcon,
} from "./components/icons/BrandIcons";
import {
  CardSkeletonGrid,
  HoldToConfirmButton,
  LiquidHeart,
  MagneticButton,
  OriginMenu,
  ProgressButton,
  SearchExpand,
  SkeletonHandoff,
  SquashToggle,
  TapPill,
  VelocityTiltCard,
} from "./components/motion/primitives";
import { TERMINAL_THEMES, getTerminalTheme } from "./data/terminalThemes";
import { TERMS_VERSION } from "./data/termsContent";
import type {
  AppInfo,
  CloudflareStatus,
  ConnectionLog,
  CreateHostInput,
  HostEntry,
  HostGroup,
  KeychainItem,
  KnownHost,
  NavSection,
  PortForward,
  Protocol,
  SessionTab,
  Snippet,
  ThemeMode,
} from "./types";
import { DEFAULT_PORTS } from "./types";

function parseQuickConnect(raw: string): {
  protocol: Protocol;
  username: string;
  hostname: string;
  port: number;
  useCloudflared: boolean;
} | null {
  const input = raw.trim();
  if (!input) return null;
  let cleaned = input;
  let protocol: Protocol = "ssh";
  let useCloudflared = false;

  if (/^(cf|cloudflared)\s+/i.test(cleaned)) {
    useCloudflared = true;
    cleaned = cleaned.replace(/^(cf|cloudflared)\s+/i, "").trim();
  }

  if (/^https?:\/\//i.test(cleaned)) {
    return { protocol: "browser", username: "", hostname: cleaned, port: 443, useCloudflared };
  }
  const prefixMatch = cleaned.match(/^(ssh|sftp|ftp|rdp|vnc|telnet)\s+(.+)$/i);
  if (prefixMatch) {
    protocol = prefixMatch[1].toLowerCase() as Protocol;
    cleaned = prefixMatch[2].trim();
  }

  let port = DEFAULT_PORTS[protocol];
  const portFlag = cleaned.match(/(?:-p|--port)\s+(\d+)/i);
  if (portFlag) {
    port = Number(portFlag[1]) || port;
    cleaned = cleaned.replace(portFlag[0], "").trim();
  }

  let username = "";
  const atIdx = cleaned.indexOf("@");
  if (atIdx !== -1) {
    username = cleaned.slice(0, atIdx).trim();
    cleaned = cleaned.slice(atIdx + 1).trim();
  }

  const colonMatch = cleaned.match(/^([^:\s]+):(\d+)$/);
  if (colonMatch) {
    cleaned = colonMatch[1];
    port = Number(colonMatch[2]) || port;
  }

  const hostname = cleaned.split(/\s+/)[0] ?? "";
  if (!hostname) return null;
  return { protocol, username, hostname, port, useCloudflared };
}

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>("light");
  const [terminalThemeId, setTerminalThemeId] = useState("termius-dark");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [nav, setNav] = useState<NavSection>("hosts");
  const [sectionLoading, setSectionLoading] = useState(false);

  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [groups, setGroups] = useState<HostGroup[]>([]);
  const [hosts, setHosts] = useState<HostEntry[]>([]);
  const [keychain, setKeychain] = useState<KeychainItem[]>([]);
  const [portForwards, setPortForwards] = useState<PortForward[]>([]);
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [knownHosts, setKnownHosts] = useState<KnownHost[]>([]);
  const [logs, setLogs] = useState<ConnectionLog[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [cfStatus, setCfStatus] = useState<CloudflareStatus | null>(null);
  const [warpBusy, setWarpBusy] = useState(false);
  const [warpError, setWarpError] = useState<string | null>(null);

  const [quickConnect, setQuickConnect] = useState("");
  const [emptyAddress, setEmptyAddress] = useState("");
  const [continueState, setContinueState] = useState<"idle" | "loading" | "done">("idle");
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<string>("all");

  // Origin-aware menu states
  const [menuOpen, setMenuOpen] = useState(false);
  const [vaultMenuOpen, setVaultMenuOpen] = useState(false);
  const [newTabMenuOpen, setNewTabMenuOpen] = useState(false);
  const [newHostMenuOpen, setNewHostMenuOpen] = useState(false);
  const [tagMenuOpen, setTagMenuOpen] = useState(false);
  const [groupMenuOpen, setGroupMenuOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");

  // Drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingHost, setEditingHost] = useState<HostEntry | null>(null);
  const [prefillAddress, setPrefillAddress] = useState("");

  // Tabs
  const [tabs, setTabs] = useState<SessionTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>("__vault__");

  const [bootLoaded, setBootLoaded] = useState(false);

  const applyTheme = useCallback((next: ThemeMode) => {
    setTheme(next);
    document.documentElement.setAttribute("data-theme", next);
  }, []);

  const toggleTheme = useCallback(async () => {
    const next: ThemeMode = theme === "light" ? "dark" : "light";
    applyTheme(next);
    try {
      await api.setSetting("theme", next);
    } catch {
      // ignore
    }
  }, [theme, applyTheme]);

  const selectTerminalTheme = useCallback(async (id: string) => {
    setTerminalThemeId(id);
    try {
      await api.setSetting("terminal_theme", id);
    } catch {
      // ignore
    }
  }, []);

  const refreshCloudflare = useCallback(async () => {
    try {
      const status = await api.getCloudflareStatus();
      setCfStatus(status);
      setWarpError(null);
    } catch (err) {
      setWarpError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const logEvent = useCallback(
    async (
      hostName: string,
      protocol: string,
      target: string,
      status: string,
      message: string,
    ) => {
      try {
        const created = await api.appendLog(hostName, protocol, target, status, message);
        setLogs((prev) => [created, ...prev].slice(0, 200));
      } catch {
        // non-fatal
      }
    },
    [],
  );

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", "light");
    const boot = async () => {
      try {
        const [info, g, h, kc, pf, sn, kh, lg, s] = await Promise.all([
          api.getAppInfo(),
          api.listGroups(),
          api.listHosts(),
          api.listKeychain(),
          api.listPortForwards(),
          api.listSnippets(),
          api.listKnownHosts(),
          api.listLogs(),
          api.getSettings(),
        ]);
        setAppInfo(info);
        setGroups(g);
        setHosts(h);
        setKeychain(kc);
        setPortForwards(pf);
        setSnippets(sn);
        setKnownHosts(kh);
        setLogs(lg);
        setSettings(s);
        if (s["theme"] === "dark" || s["theme"] === "light") {
          applyTheme(s["theme"]);
        }
        if (s["terminal_theme"]) {
          setTerminalThemeId(s["terminal_theme"]);
        }
      } finally {
        setBootLoaded(true);
      }
      void refreshCloudflare();
    };
    void boot();
  }, [applyTheme, refreshCloudflare]);

  const switchSection = (next: NavSection) => {
    setActiveTabId("__vault__");
    if (next === nav) return;
    setSectionLoading(true);
    setNav(next);
    window.setTimeout(() => setSectionLoading(false), 150);
  };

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
    void logEvent(label, "local", command, "started", "Local shell");
  };

  const openSftpTab = () => {
    const existing = tabs.find((t) => t.kind === "sftp");
    if (existing) {
      setActiveTabId(existing.id);
      return;
    }
    const id = "sftp-main";
    setTabs((prev) => [
      ...prev,
      { id, title: "SFTP", kind: "sftp", protocol: "sftp" },
    ]);
    setActiveTabId(id);
  };

  const openHostTab = async (host: HostEntry) => {
    if (host.protocol === "local") {
      openLocalShell(host.name, host.hostname || "powershell.exe");
      return;
    }

    const tabId = `host-${crypto.randomUUID()}`;
    let targetHost = host.hostname;
    let targetPort = host.port || DEFAULT_PORTS[host.protocol];
    let routedEndpoint = `${host.hostname}${targetPort ? `:${targetPort}` : ""}`;
    let tunnelSessionKey: string | undefined;

    if (host.useCloudflared) {
      try {
        const key = tabId;
        const customPort = !host.preroutedPort && host.port > 0 ? host.port : null;
        const info = await api.startCloudflaredTunnel(
          key,
          host.hostname,
          host.protocol,
          customPort,
        );
        tunnelSessionKey = info.sessionKey;
        targetHost = info.localHost;
        targetPort = info.localPort;
        routedEndpoint = `${info.localHost}:${info.localPort}`;
        void logEvent(
          host.name,
          host.protocol,
          `${host.hostname} -> ${routedEndpoint}`,
          "tunnel-ready",
          `cloudflared bound local port ${info.localPort}`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        void logEvent(host.name, host.protocol, host.hostname, "error", msg);
        setWarpError(msg);
        return;
      }
    } else {
      void logEvent(
        host.name,
        host.protocol,
        routedEndpoint,
        host.protocol === "ssh" ? "connecting" : "queued",
        host.protocol === "ssh" ? "Opening SSH session" : "Direct connection",
      );
    }

    setTabs((prev) => [
      ...prev,
      {
        id: tabId,
        title: host.name,
        kind: host.protocol === "ssh" ? "ssh" : "placeholder",
        protocol: host.protocol,
        subtitle: `${host.username ? `${host.username}@` : ""}${host.hostname}`,
        targetHost,
        targetPort,
        displayHostname: host.hostname,
        username: host.username,
        routedEndpoint,
        tunnelSessionKey,
        host,
      },
    ]);
    setActiveTabId(tabId);
  };

  const handleQuickConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseQuickConnect(quickConnect);
    if (!parsed) return;
    const id = `qc-${crypto.randomUUID()}`;
    let targetHost = parsed.hostname;
    let targetPort = parsed.port || DEFAULT_PORTS[parsed.protocol];
    let routedEndpoint = `${parsed.hostname}:${targetPort}`;
    let tunnelSessionKey: string | undefined;

    if (parsed.useCloudflared) {
      try {
        const info = await api.startCloudflaredTunnel(
          id,
          parsed.hostname,
          parsed.protocol,
          null,
        );
        tunnelSessionKey = info.sessionKey;
        targetHost = info.localHost;
        targetPort = info.localPort;
        routedEndpoint = `${info.localHost}:${info.localPort}`;
      } catch (err) {
        setWarpError(err instanceof Error ? err.message : String(err));
        return;
      }
    }

    setTabs((prev) => [
      ...prev,
      {
        id,
        title: parsed.hostname,
        kind: parsed.protocol === "ssh" ? "ssh" : "placeholder",
        protocol: parsed.protocol,
        subtitle: `${parsed.username ? `${parsed.username}@` : ""}${parsed.hostname}`,
        targetHost,
        targetPort,
        displayHostname: parsed.hostname,
        username: parsed.username,
        routedEndpoint,
        tunnelSessionKey,
      },
    ]);
    setActiveTabId(id);
    void logEvent(
      parsed.hostname,
      parsed.protocol,
      routedEndpoint,
      parsed.protocol === "ssh" ? "connecting" : "queued",
      "Quick connect",
    );
    setQuickConnect("");
  };

  const closeTab = (id: string) => {
    const closing = tabs.find((t) => t.id === id);
    if (closing?.tunnelSessionKey) {
      void api.stopCloudflaredTunnel(closing.tunnelSessionKey);
    }
    setTabs((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (activeTabId === id) {
        setActiveTabId(next.length > 0 ? next[next.length - 1].id : "__vault__");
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
      useCloudflared: host.useCloudflared,
      preroutedPort: host.preroutedPort,
      tags: host.tags,
      notes: host.notes,
      favorite: !host.favorite,
    });
    setHosts((prev) => prev.map((h) => (h.id === host.id ? updated : h)));
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    const palette = ["#1085ee", "#4f46e5", "#0284c7", "#7c3aed", "#b45309"];
    const color = palette[groups.length % palette.length];
    const created = await api.createGroup(newGroupName.trim(), color);
    setGroups((prev) => [...prev, created]);
    setNewGroupName("");
  };

  const handleToggleWarp = async (nextConnect?: boolean) => {
    if (!cfStatus?.warpFound || warpBusy) return;
    const target = nextConnect ?? !cfStatus.warpConnected;
    setWarpBusy(true);
    setWarpError(null);
    try {
      const next = await api.toggleWarp(target);
      setCfStatus(next);
      void logEvent(
        "Cloudflare WARP",
        "tunnel",
        "warp-cli",
        next.warpConnected ? "connected" : "disconnected",
        next.warpStatusText,
      );
    } catch (err) {
      setWarpError(err instanceof Error ? err.message : String(err));
    } finally {
      setWarpBusy(false);
    }
  };

  const allTags = useMemo(
    () => Array.from(new Set(hosts.flatMap((h) => h.tags))).sort(),
    [hosts],
  );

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
      if (selectedTag && !h.tags.includes(selectedTag)) return false;
      if (!q) return true;
      return (
        h.name.toLowerCase().includes(q) ||
        h.hostname.toLowerCase().includes(q) ||
        h.protocol.toLowerCase().includes(q) ||
        h.username.toLowerCase().includes(q) ||
        h.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [hosts, search, selectedGroup, selectedTag]);

  const defaultShell = appInfo?.availableShells[0];
  const appWindow = () => getCurrentWindow();

  const primaryNav: { id: NavSection; label: string; icon: React.ReactNode }[] = [
    { id: "hosts", label: "Hosts", icon: <Server className="h-4 w-4" /> },
    { id: "keychain", label: "Keychain", icon: <KeyRound className="h-4 w-4" /> },
    { id: "port_forwarding", label: "Port Forwarding", icon: <ArrowRightLeft className="h-4 w-4" /> },
    { id: "snippets", label: "Snippets", icon: <Code2 className="h-4 w-4" /> },
    { id: "known_hosts", label: "Known Hosts", icon: <Fingerprint className="h-4 w-4" /> },
    { id: "logs", label: "Logs", icon: <Clock className="h-4 w-4" /> },
  ];

  const extNav: { id: NavSection; label: string; icon: React.ReactNode }[] = [
    { id: "browser", label: "Browser", icon: <Globe className="h-4 w-4" /> },
    { id: "x11", label: "X11 Server", icon: <Monitor className="h-4 w-4" /> },
  ];

  const startEmptyContinue = (e: React.FormEvent) => {
    e.preventDefault();
    setContinueState("loading");
    window.setTimeout(() => {
      setEditingHost(null);
      setPrefillAddress(emptyAddress.trim());
      setDrawerOpen(true);
      setContinueState("idle");
    }, 160);
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--t-canvas)] text-[var(--t-text)]">
      {/* ================================================================= */}
      {/* TITLEBAR (#282b3d from uploaded swatch) + WARP TOGGLE IN TOP BAR  */}
      {/* ================================================================= */}
      <header
        data-tauri-drag-region
        className="kb-drag-region relative z-40 flex h-[44px] shrink-0 items-center border-b border-[var(--t-titlebar-border)] bg-[var(--t-titlebar)] px-2 text-[var(--t-titlebar-text)]"
      >
        <div className="kb-no-drag relative mr-1.5">
          <button
            type="button"
            title="Menu"
            onClick={() => setMenuOpen((v) => !v)}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--t-titlebar-muted)] hover:bg-[var(--t-titlebar-hover)] hover:text-white"
          >
            <Menu className="h-4 w-4" />
          </button>
          <OriginMenu open={menuOpen} onClose={() => setMenuOpen(false)} origin="top left">
            <MenuItem
              label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
              onClick={() => {
                setSidebarOpen((v) => !v);
                setMenuOpen(false);
              }}
            />
            <MenuItem
              label={theme === "light" ? "Dark UI" : "Light UI"}
              icon={theme === "light" ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
              onClick={() => {
                void toggleTheme();
                setMenuOpen(false);
              }}
            />
            <div className="my-1 border-t border-[var(--t-border)]" />
            <MenuItem
              label="Terms & Conditions"
              icon={<ScrollText className="h-3.5 w-3.5" />}
              onClick={() => {
                switchSection("terms");
                setMenuOpen(false);
              }}
            />
            <MenuItem
              label="Settings"
              icon={<Settings className="h-3.5 w-3.5" />}
              onClick={() => {
                switchSection("settings");
                setMenuOpen(false);
              }}
            />
          </OriginMenu>
        </div>

        {/* Vaults Split Pill */}
        <div className="kb-no-drag relative mr-1.5 flex h-[30px] items-center rounded-lg bg-[var(--t-titlebar-tab)]">
          <button
            type="button"
            onClick={() => setActiveTabId("__vault__")}
            className={`flex h-full items-center gap-2 rounded-l-lg px-2.5 text-xs font-medium transition ${
              activeTabId === "__vault__"
                ? "text-white"
                : "text-[var(--t-titlebar-muted)] hover:text-white"
            }`}
          >
            <Box className="h-3.5 w-3.5" />
            <span>Vaults</span>
            <CloudOff className="h-3 w-3 text-[var(--t-titlebar-muted)]" />
          </button>
          <span className="h-4 w-px bg-white/10" />
          <button
            type="button"
            onClick={() => setVaultMenuOpen((v) => !v)}
            className="flex h-full items-center rounded-r-lg px-1.5 text-[var(--t-titlebar-muted)] hover:bg-white/5 hover:text-white"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>

          <OriginMenu open={vaultMenuOpen} onClose={() => setVaultMenuOpen(false)} origin="top left">
            <MenuItem
              label={`All Hosts (${hosts.length})`}
              onClick={() => {
                setSelectedGroup("all");
                switchSection("hosts");
                setVaultMenuOpen(false);
              }}
            />
            <MenuItem
              label={`Favorites (${hosts.filter((h) => h.favorite).length})`}
              onClick={() => {
                setSelectedGroup("favorites");
                switchSection("hosts");
                setVaultMenuOpen(false);
              }}
            />
            {groups.map((g) => (
              <MenuItem
                key={g.id}
                label={g.name}
                onClick={() => {
                  setSelectedGroup(g.id);
                  switchSection("hosts");
                  setVaultMenuOpen(false);
                }}
              />
            ))}
          </OriginMenu>
        </div>

        {/* SFTP Pill */}
        <button
          type="button"
          onClick={openSftpTab}
          className={`kb-no-drag mr-1.5 flex h-[30px] items-center gap-2 rounded-lg px-2.5 text-xs font-medium transition ${
            tabs.find((t) => t.id === activeTabId)?.kind === "sftp"
              ? "bg-[#434966] text-white"
              : "bg-[var(--t-titlebar-tab)]/75 text-[var(--t-titlebar-muted)] hover:bg-[var(--t-titlebar-hover)] hover:text-white"
          }`}
        >
          <Folder className="h-3.5 w-3.5" />
          <span>SFTP</span>
        </button>

        {/* Session Tabs */}
        <div className="kb-no-drag flex min-w-0 items-center gap-1 overflow-x-auto">
          {tabs
            .filter((t) => t.kind !== "sftp")
            .map((tab) => {
              const isActive = activeTabId === tab.id;
              return (
                <div
                  key={tab.id}
                  onClick={() => setActiveTabId(tab.id)}
                  className={`flex h-[30px] max-w-[190px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs transition ${
                    isActive
                      ? "bg-[#434966] text-white"
                      : "bg-[var(--t-titlebar-tab)]/60 text-[var(--t-titlebar-muted)] hover:bg-[var(--t-titlebar-hover)] hover:text-white"
                  }`}
                >
                  {tab.kind === "local-pty" ? (
                    <ShellIcon id={tab.title.toLowerCase().includes("cmd") ? "cmd" : "pwsh"} className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <ProtocolIcon protocol={tab.protocol} className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="truncate">{tab.title}</span>
                  {tab.tunnelSessionKey && <CloudflareIcon className="h-3.5 w-3.5 shrink-0" />}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(tab.id);
                    }}
                    className="ml-0.5 rounded p-0.5 hover:bg-white/15"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
        </div>

        {/* + Tab Menu */}
        <div className="kb-no-drag relative ml-1">
          <MagneticButton
            strength={0.22}
            onClick={() => setNewTabMenuOpen((v) => !v)}
            title="New tab"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--t-titlebar-muted)] hover:bg-[var(--t-titlebar-hover)] hover:text-white"
          >
            <Plus className="h-4 w-4" />
          </MagneticButton>
          <OriginMenu open={newTabMenuOpen} onClose={() => setNewTabMenuOpen(false)} origin="top left">
            {appInfo?.availableShells.map((sh) => (
              <MenuItem
                key={sh.id}
                icon={<ShellIcon id={sh.id} className="h-3.5 w-3.5" />}
                label={sh.label}
                onClick={() => {
                  openLocalShell(sh.label, sh.command);
                  setNewTabMenuOpen(false);
                }}
              />
            ))}
            <div className="my-1 border-t border-[var(--t-border)]" />
            <MenuItem
              icon={<Plus className="h-3.5 w-3.5" />}
              label="New Host"
              onClick={() => {
                setEditingHost(null);
                setPrefillAddress("");
                setDrawerOpen(true);
                setNewTabMenuOpen(false);
              }}
            />
          </OriginMenu>
        </div>

        <div className="flex-1" />

        {/* TOP NAVBAR WARP TOGGLE (Colorblind-safe: Icon + Text + Toggle!) */}
        <div className="kb-no-drag mr-2 flex items-center gap-2 rounded-lg border border-white/12 bg-[var(--t-titlebar-tab)] px-2.5 py-1">
          <WarpBadgeIcon connected={Boolean(cfStatus?.warpConnected)} className="h-4 w-4" />
          <span className="text-[11px] font-semibold tracking-wide text-white">
            {cfStatus?.warpFound
              ? cfStatus.warpConnected
                ? "WARP ON"
                : "WARP OFF"
              : "NO WARP"}
          </span>
          <SquashToggle
            checked={Boolean(cfStatus?.warpConnected)}
            disabled={!cfStatus?.warpFound || warpBusy}
            onChange={(next) => void handleToggleWarp(next)}
            size="sm"
            ariaLabel="Toggle Cloudflare WARP"
          />
        </div>

        {/* Window Controls */}
        <div className="kb-no-drag flex items-center gap-0.5">
          <button
            type="button"
            aria-label="Minimize"
            onClick={() => void appWindow().minimize()}
            className="flex h-8 w-9 items-center justify-center rounded-md text-[var(--t-titlebar-muted)] hover:bg-[var(--t-titlebar-hover)] hover:text-white"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="Maximize"
            onClick={() => void appWindow().toggleMaximize()}
            className="flex h-8 w-9 items-center justify-center rounded-md text-[var(--t-titlebar-muted)] hover:bg-[var(--t-titlebar-hover)] hover:text-white"
          >
            <Square className="h-3 w-3" />
          </button>
          <button
            type="button"
            aria-label="Close"
            onClick={() => void appWindow().close()}
            className="flex h-8 w-9 items-center justify-center rounded-md text-[var(--t-titlebar-muted)] hover:bg-[#dc2626] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* WARP / Tunnel Error Banner if triggered */}
      {warpError && (
        <div className="flex items-center justify-between border-b border-[var(--t-danger)]/30 bg-[var(--t-danger)]/10 px-4 py-1.5 text-xs text-[var(--t-danger)]">
          <span>{warpError}</span>
          <button type="button" onClick={() => setWarpError(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* ================================================================= */}
      {/* BODY: Lighter Sidebar (#fff) vs Deeper Canvas (#e6eaf0)           */}
      {/* ================================================================= */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <AnimatePresence initial={false}>
          {activeTabId === "__vault__" && sidebarOpen && (
            <motion.aside
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: 216, opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={{ type: "spring", stiffness: 420, damping: 38 }}
              className="flex shrink-0 flex-col overflow-hidden border-r border-[var(--t-border)] bg-[var(--t-sidebar)] shadow-[1px_0_0_var(--t-border)]"
            >
              <div className="flex w-[216px] flex-1 flex-col p-2.5">
                <div className="space-y-0.5">
                  {primaryNav.map((item) => {
                    const active = nav === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => switchSection(item.id)}
                        className={`relative flex w-full items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors ${
                          active
                            ? "text-[var(--t-text)]"
                            : "text-[var(--t-text-secondary)] hover:bg-[var(--t-hover)] hover:text-[var(--t-text)]"
                        }`}
                      >
                        {active && (
                          <TapPill
                            layoutId="sidebar-pill"
                            className="rounded-lg border border-[var(--t-border)] bg-[var(--t-active-pill)]"
                          />
                        )}
                        <span className="relative z-10">{item.icon}</span>
                        <span className="relative z-10">{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="my-3 border-t border-[var(--t-border)]" />

                <div className="space-y-0.5">
                  {extNav.map((item) => {
                    const active = nav === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => switchSection(item.id)}
                        className={`relative flex w-full items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors ${
                          active
                            ? "text-[var(--t-text)]"
                            : "text-[var(--t-text-secondary)] hover:bg-[var(--t-hover)] hover:text-[var(--t-text)]"
                        }`}
                      >
                        {active && (
                          <TapPill
                            layoutId="sidebar-pill"
                            className="rounded-lg border border-[var(--t-border)] bg-[var(--t-active-pill)]"
                          />
                        )}
                        <span className="relative z-10">{item.icon}</span>
                        <span className="relative z-10">{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-auto space-y-1 border-t border-[var(--t-border)] pt-3">
                  <div className="flex items-center justify-between px-3 py-1.5 text-xs text-[var(--t-text-secondary)]">
                    <span className="flex items-center gap-2 font-medium">
                      {theme === "dark" ? (
                        <Moon className="h-3.5 w-3.5" />
                      ) : (
                        <Sun className="h-3.5 w-3.5" />
                      )}
                      {theme === "dark" ? "Dark UI" : "Light UI"}
                    </span>
                    <SquashToggle
                      checked={theme === "dark"}
                      onChange={() => void toggleTheme()}
                      size="sm"
                      ariaLabel="Toggle UI theme"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => switchSection("terms")}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-1.5 text-xs font-medium ${
                      nav === "terms"
                        ? "bg-[var(--t-active-pill)] text-[var(--t-text)]"
                        : "text-[var(--t-text-secondary)] hover:bg-[var(--t-hover)]"
                    }`}
                  >
                    <ScrollText className="h-3.5 w-3.5" />
                    <span>Terms</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => switchSection("settings")}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-1.5 text-xs font-medium ${
                      nav === "settings"
                        ? "bg-[var(--t-active-pill)] text-[var(--t-text)]"
                        : "text-[var(--t-text-secondary)] hover:bg-[var(--t-hover)]"
                    }`}
                  >
                    <Settings className="h-3.5 w-3.5" />
                    <span>Settings</span>
                  </button>
                </div>
              </div>
            </motion.aside>
          )}
        </AnimatePresence>

        {/* Main Content */}
        <main className="relative min-w-0 flex-1 overflow-hidden">
          {tabs.map((tab) => {
            const isActive = activeTabId === tab.id;
            return (
              <div
                key={tab.id}
                className={isActive ? "absolute inset-0 flex flex-col" : "hidden"}
              >
                {tab.kind === "local-pty" && tab.shellCommand ? (
                  <TerminalView
                    shellCommand={tab.shellCommand}
                    active={isActive}
                    terminalThemeId={terminalThemeId}
                  />
                ) : tab.kind === "ssh" && tab.targetHost && tab.targetPort ? (
                  <SshView
                    targetHost={tab.targetHost}
                    targetPort={tab.targetPort}
                    displayHostname={tab.displayHostname ?? tab.targetHost}
                    initialUsername={tab.username ?? ""}
                    tunneled={Boolean(tab.tunnelSessionKey)}
                    active={isActive}
                    terminalThemeId={terminalThemeId}
                    snippets={snippets}
                    onCreateSnippet={async (input) => {
                      const created = await api.createSnippet(input);
                      setSnippets((prev) => [created, ...prev]);
                    }}
                    onAuthenticated={(fp) => {
                      void api.listKnownHosts().then(setKnownHosts).catch(() => {});
                      void logEvent(
                        tab.title,
                        "ssh",
                        tab.routedEndpoint ?? tab.targetHost ?? "",
                        "connected",
                        fp ? `Authenticated (${fp})` : "Authenticated",
                      );
                    }}
                  />
                ) : (
                  <div className="flex h-full items-center justify-center bg-[var(--t-canvas)] p-8">
                    <div className="max-w-md rounded-2xl border border-[var(--t-border)] bg-[var(--t-surface)] p-7 text-center shadow-sm">
                      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--t-border)] bg-[var(--t-surface-elevated)]">
                        <ProtocolIcon protocol={tab.protocol} className="h-6 w-6" />
                      </div>
                      <h3 className="mt-3 text-base font-semibold text-[var(--t-text)]">
                        {tab.title}
                      </h3>
                      <p className="mt-1 font-mono text-xs text-[var(--t-text-secondary)]">
                        {tab.subtitle}
                      </p>
                      {tab.routedEndpoint && (
                        <div className="mt-3 inline-flex items-center gap-2 rounded-lg border border-[var(--t-border)] bg-[var(--t-surface-elevated)] px-3 py-1.5 font-mono text-[11px] text-[var(--t-text)]">
                          {tab.tunnelSessionKey && <CloudflareIcon className="h-3.5 w-3.5" />}
                          <span>Routed &rarr; {tab.routedEndpoint}</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {activeTabId === "__vault__" && (
            <div className="h-full overflow-hidden">
              {nav === "hosts" && (
                <div className="flex h-full flex-col">
                  {/* Lighter Toolbar with Crisp Bottom Border */}
                  <div className="border-b border-[var(--t-border)] bg-[var(--t-toolbar)] px-5 pt-3 pb-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                    <form
                      onSubmit={handleQuickConnect}
                      className="flex h-[38px] items-center gap-2 rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] pr-1.5 pl-3.5 transition-colors focus-within:border-[var(--t-accent)]"
                    >
                      <input
                        value={quickConnect}
                        onChange={(e) => setQuickConnect(e.target.value)}
                        placeholder='Type "ssh user@hostname -p port" or "cf ssh.domain.com"...'
                        className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--t-text)] outline-none placeholder:text-[var(--t-text-muted)]"
                      />
                      <MagneticButton
                        type="submit"
                        strength={0.2}
                        disabled={!quickConnect.trim()}
                        className={`h-[26px] rounded-md px-3 text-xs font-semibold transition ${
                          quickConnect.trim()
                            ? "bg-[var(--t-accent)] text-white hover:bg-[var(--t-accent-hover)]"
                            : "bg-[var(--t-control-bg)] text-[var(--t-text-muted)]"
                        }`}
                      >
                        Connect
                      </MagneticButton>
                    </form>

                    <div className="mt-2.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <div className="relative flex h-8 items-center rounded-lg border border-[var(--t-border)] bg-[var(--t-active-pill)]">
                          <MagneticButton
                            strength={0.18}
                            onClick={() => {
                              setEditingHost(null);
                              setPrefillAddress("");
                              setDrawerOpen(true);
                            }}
                            className="flex h-full items-center gap-1.5 rounded-l-lg px-3 text-xs font-semibold text-[var(--t-text)] hover:bg-[var(--t-hover)]"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>New host</span>
                          </MagneticButton>
                          <span className="h-4 w-px bg-[var(--t-border-strong)]" />
                          <button
                            type="button"
                            onClick={() => setNewHostMenuOpen((v) => !v)}
                            className="flex h-full items-center rounded-r-lg px-2 text-[var(--t-text-secondary)] hover:bg-[var(--t-hover)]"
                          >
                            <ChevronDown className="h-3.5 w-3.5" />
                          </button>
                          <OriginMenu
                            open={newHostMenuOpen}
                            onClose={() => setNewHostMenuOpen(false)}
                            origin="top left"
                          >
                            {(["ssh", "rdp", "vnc", "sftp", "ftp", "browser"] as Protocol[]).map(
                              (proto) => (
                                <MenuItem
                                  key={proto}
                                  icon={<ProtocolIcon protocol={proto} className="h-3.5 w-3.5" />}
                                  label={proto.toUpperCase()}
                                  onClick={() => {
                                    setEditingHost(null);
                                    setPrefillAddress("");
                                    setDrawerOpen(true);
                                    setNewHostMenuOpen(false);
                                  }}
                                />
                              ),
                            )}
                          </OriginMenu>
                        </div>

                        {defaultShell && (
                          <button
                            type="button"
                            onClick={() => openLocalShell(defaultShell.label, defaultShell.command)}
                            className="flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-[var(--t-text)] hover:bg-[var(--t-hover)]"
                          >
                            <ShellIcon id={defaultShell.id} className="h-4 w-4" />
                            <span>Terminal</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            setEditingHost(null);
                            setPrefillAddress("COM3");
                            setDrawerOpen(true);
                          }}
                          className="flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-[var(--t-text)] hover:bg-[var(--t-hover)]"
                        >
                          <Usb className="h-3.5 w-3.5" />
                          <span>Serial</span>
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        <SearchExpand
                          value={search}
                          onChange={setSearch}
                          placeholder="Filter hosts..."
                        />

                        <div className="flex h-8 items-center rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] p-0.5">
                          <button
                            type="button"
                            title="Grid view"
                            onClick={() => setViewMode("grid")}
                            className="relative flex h-7 w-7 items-center justify-center rounded-md text-[var(--t-text-secondary)]"
                          >
                            {viewMode === "grid" && (
                              <TapPill
                                layoutId="view-mode-pill"
                                className="rounded-md bg-[var(--t-surface)] shadow-xs"
                              />
                            )}
                            <LayoutGrid className="relative z-10 h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title="List view"
                            onClick={() => setViewMode("list")}
                            className="relative flex h-7 w-7 items-center justify-center rounded-md text-[var(--t-text-secondary)]"
                          >
                            {viewMode === "list" && (
                              <TapPill
                                layoutId="view-mode-pill"
                                className="rounded-md bg-[var(--t-surface)] shadow-xs"
                              />
                            )}
                            <List className="relative z-10 h-3.5 w-3.5" />
                          </button>
                        </div>

                        <div className="relative">
                          <button
                            type="button"
                            title="Filter by tag"
                            onClick={() => setTagMenuOpen((v) => !v)}
                            className={`flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--t-hover)] ${
                              selectedTag
                                ? "text-[var(--t-accent)]"
                                : "text-[var(--t-text-secondary)]"
                            }`}
                          >
                            <Tag className="h-4 w-4" />
                          </button>
                          <OriginMenu
                            open={tagMenuOpen}
                            onClose={() => setTagMenuOpen(false)}
                            align="right"
                            origin="top right"
                          >
                            <MenuItem
                              label="All tags"
                              onClick={() => {
                                setSelectedTag(null);
                                setTagMenuOpen(false);
                              }}
                            />
                            {allTags.map((tag) => (
                              <MenuItem
                                key={tag}
                                label={`#${tag}`}
                                onClick={() => {
                                  setSelectedTag(tag);
                                  setTagMenuOpen(false);
                                }}
                              />
                            ))}
                          </OriginMenu>
                        </div>

                        <div className="relative">
                          <button
                            type="button"
                            title="Groups"
                            onClick={() => setGroupMenuOpen((v) => !v)}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--t-text-secondary)] hover:bg-[var(--t-hover)]"
                          >
                            <Folder className="h-4 w-4" />
                          </button>
                          <OriginMenu
                            open={groupMenuOpen}
                            onClose={() => setGroupMenuOpen(false)}
                            align="right"
                            origin="top right"
                            className="w-[220px]"
                          >
                            <form onSubmit={handleCreateGroup} className="flex gap-1 p-1">
                              <input
                                value={newGroupName}
                                onChange={(e) => setNewGroupName(e.target.value)}
                                placeholder="New group..."
                                className="min-w-0 flex-1 rounded-md border border-[var(--t-border)] bg-[var(--t-input-bg)] px-2 py-1 text-xs text-[var(--t-text)] outline-none"
                              />
                              <button
                                type="submit"
                                className="rounded-md bg-[var(--t-accent)] px-2 text-xs font-semibold text-white"
                              >
                                Add
                              </button>
                            </form>
                            <div className="my-1 border-t border-[var(--t-border)]" />
                            <MenuItem
                              label="All groups"
                              onClick={() => {
                                setSelectedGroup("all");
                                setGroupMenuOpen(false);
                              }}
                            />
                            {groups.map((g) => (
                              <MenuItem
                                key={g.id}
                                label={g.name}
                                onClick={() => {
                                  setSelectedGroup(g.id);
                                  setGroupMenuOpen(false);
                                }}
                              />
                            ))}
                          </OriginMenu>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Hosts Body (Deeper background contrasting crisp #fff cards) */}
                  <div className="flex-1 overflow-y-auto p-5">
                    <SkeletonHandoff
                      loading={sectionLoading}
                      skeleton={<CardSkeletonGrid count={6} />}
                      className="h-full"
                    >
                      {filteredHosts.length === 0 ? (
                        <div className="flex h-full min-h-[380px] flex-col items-center justify-center px-4 text-center">
                          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[var(--t-border)] bg-[var(--t-surface)] shadow-xs">
                            <ProtocolIcon protocol="ssh" className="h-7 w-7" />
                          </div>
                          <h2 className="mt-4 text-[18px] font-semibold text-[var(--t-text)]">
                            {hosts.length === 0 ? "Create host" : "No matching hosts"}
                          </h2>
                          {hosts.length === 0 && (
                            <form
                              onSubmit={startEmptyContinue}
                              className="mt-5 w-full max-w-[360px] space-y-3"
                            >
                              <input
                                value={emptyAddress}
                                onChange={(e) => setEmptyAddress(e.target.value)}
                                placeholder="Type IP or Hostname"
                                className="h-10 w-full rounded-lg border border-[var(--t-border-strong)] bg-[var(--t-surface)] px-3.5 text-[13px] text-[var(--t-text)] shadow-xs outline-none placeholder:text-[var(--t-text-muted)] focus:border-[var(--t-accent)]"
                              />
                              <ProgressButton
                                type="submit"
                                status={continueState}
                                idleLabel="Continue"
                                loadingLabel="Opening..."
                                doneLabel="Ready"
                                className="h-10 w-full rounded-lg bg-[var(--t-accent)] text-[13px] font-semibold text-white shadow-xs hover:bg-[var(--t-accent-hover)]"
                              />
                            </form>
                          )}
                        </div>
                      ) : viewMode === "grid" ? (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                          {filteredHosts.map((host) => (
                            <VelocityTiltCard
                              key={host.id}
                              onDoubleClick={() => void openHostTab(host)}
                              className="group cursor-pointer rounded-xl border border-[var(--t-border)] bg-[var(--t-surface)] p-4 shadow-xs transition-colors hover:border-[var(--t-border-strong)]"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <ProtocolIcon protocol={host.protocol} className="h-5 w-5" />
                                  <span className="rounded border border-[var(--t-border)] bg-[var(--t-surface-elevated)] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-[var(--t-text)]">
                                    {host.protocol}
                                  </span>
                                  {host.useCloudflared && (
                                    <span
                                      title="Cloudflared Tunnel"
                                      className="inline-flex items-center gap-1 rounded border border-[var(--t-border)] bg-[var(--t-surface-elevated)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--t-text-secondary)]"
                                    >
                                      <CloudflareIcon className="h-3 w-3" />
                                      CF
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-0.5">
                                  <LiquidHeart
                                    active={host.favorite}
                                    onToggle={() => void handleToggleFavorite(host)}
                                  />
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setEditingHost(host);
                                      setPrefillAddress("");
                                      setDrawerOpen(true);
                                    }}
                                    className="rounded-full p-1.5 text-[var(--t-text-muted)] opacity-0 transition group-hover:opacity-100 hover:bg-[var(--t-hover)] hover:text-[var(--t-text)]"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <HoldToConfirmButton
                                    onConfirm={() => handleDeleteHost(host.id)}
                                    className="rounded-full p-1.5 text-[var(--t-text-muted)] opacity-0 transition group-hover:opacity-100 hover:text-[var(--t-danger)]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </HoldToConfirmButton>
                                </div>
                              </div>
                              <h3 className="mt-3 truncate text-sm font-semibold text-[var(--t-text)]">
                                {host.name}
                              </h3>
                              <p className="mt-0.5 truncate font-mono text-[11px] text-[var(--t-text-muted)]">
                                {host.username ? `${host.username}@` : ""}
                                {host.hostname}
                                {(!host.useCloudflared || !host.preroutedPort) && host.port
                                  ? `:${host.port}`
                                  : ""}
                              </p>
                              {host.tags.length > 0 && (
                                <div className="mt-2.5 flex flex-wrap gap-1">
                                  {host.tags.map((tag) => (
                                    <span
                                      key={tag}
                                      className="rounded border border-[var(--t-border)] bg-[var(--t-surface-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--t-text-secondary)]"
                                    >
                                      #{tag}
                                    </span>
                                  ))}
                                </div>
                              )}
                              <MagneticButton
                                strength={0.18}
                                onClick={() => void openHostTab(host)}
                                className="mt-3.5 w-full rounded-lg border border-[var(--t-border)] bg-[var(--t-surface-elevated)] py-1.5 text-xs font-semibold text-[var(--t-text)] hover:border-[var(--t-accent)] hover:bg-[var(--t-accent-soft)] hover:text-[var(--t-accent)]"
                              >
                                Connect
                              </MagneticButton>
                            </VelocityTiltCard>
                          ))}
                        </div>
                      ) : (
                        <div className="overflow-hidden rounded-xl border border-[var(--t-border)] bg-[var(--t-surface)] shadow-xs">
                          {filteredHosts.map((host, idx) => (
                            <div
                              key={host.id}
                              onDoubleClick={() => void openHostTab(host)}
                              className={`flex items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-[var(--t-hover)]/70 ${
                                idx > 0 ? "border-t border-[var(--t-border)]" : ""
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-3">
                                <ProtocolIcon protocol={host.protocol} className="h-4 w-4 shrink-0" />
                                <span className="rounded border border-[var(--t-border)] bg-[var(--t-surface-elevated)] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-[var(--t-text)]">
                                  {host.protocol}
                                </span>
                                {host.useCloudflared && <CloudflareIcon className="h-3.5 w-3.5 shrink-0" />}
                                <span className="truncate font-semibold text-[var(--t-text)]">
                                  {host.name}
                                </span>
                                <span className="truncate font-mono text-[11px] text-[var(--t-text-muted)]">
                                  {host.username ? `${host.username}@` : ""}
                                  {host.hostname}
                                </span>
                              </div>
                              <div className="flex items-center gap-1">
                                <LiquidHeart
                                  active={host.favorite}
                                  onToggle={() => void handleToggleFavorite(host)}
                                />
                                <button
                                  type="button"
                                  onClick={() => void openHostTab(host)}
                                  className="rounded-md bg-[var(--t-accent)] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[var(--t-accent-hover)]"
                                >
                                  Connect
                                </button>
                                <HoldToConfirmButton
                                  onConfirm={() => handleDeleteHost(host.id)}
                                  className="rounded-md p-1.5 text-[var(--t-text-muted)] hover:text-[var(--t-danger)]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </HoldToConfirmButton>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </SkeletonHandoff>
                  </div>
                </div>
              )}

              {nav === "keychain" && (
                <div className="h-full overflow-y-auto">
                  <SkeletonHandoff loading={sectionLoading} skeleton={<div className="p-6"><CardSkeletonGrid count={4} /></div>}>
                    <KeychainView
                      items={keychain}
                      onCreate={async (input) => {
                        const created = await api.createKeychainItem(input);
                        setKeychain((prev) => [created, ...prev]);
                      }}
                      onDelete={async (id) => {
                        await api.deleteKeychainItem(id);
                        setKeychain((prev) => prev.filter((x) => x.id !== id));
                      }}
                    />
                  </SkeletonHandoff>
                </div>
              )}

              {nav === "port_forwarding" && (
                <div className="h-full overflow-y-auto">
                  <SkeletonHandoff loading={sectionLoading} skeleton={<div className="p-6"><CardSkeletonGrid count={4} /></div>}>
                    <PortForwardingView
                      rules={portForwards}
                      hosts={hosts}
                      onCreate={async (input) => {
                        const created = await api.createPortForward(input);
                        setPortForwards((prev) => [created, ...prev]);
                      }}
                      onDelete={async (id) => {
                        await api.deletePortForward(id);
                        setPortForwards((prev) => prev.filter((x) => x.id !== id));
                      }}
                    />
                  </SkeletonHandoff>
                </div>
              )}

              {nav === "snippets" && (
                <div className="h-full overflow-y-auto">
                  <SkeletonHandoff loading={sectionLoading} skeleton={<div className="p-6"><CardSkeletonGrid count={4} /></div>}>
                    <SnippetsView
                      snippets={snippets}
                      onCreate={async (input) => {
                        const created = await api.createSnippet(input);
                        setSnippets((prev) => [created, ...prev]);
                      }}
                      onDelete={async (id) => {
                        await api.deleteSnippet(id);
                        setSnippets((prev) => prev.filter((x) => x.id !== id));
                      }}
                    />
                  </SkeletonHandoff>
                </div>
              )}

              {nav === "known_hosts" && (
                <div className="h-full overflow-y-auto">
                  <SkeletonHandoff loading={sectionLoading} skeleton={<div className="p-6"><CardSkeletonGrid count={4} /></div>}>
                    <KnownHostsView
                      entries={knownHosts}
                      onDelete={async (id) => {
                        await api.deleteKnownHost(id);
                        setKnownHosts((prev) => prev.filter((x) => x.id !== id));
                      }}
                    />
                  </SkeletonHandoff>
                </div>
              )}

              {nav === "logs" && (
                <div className="h-full overflow-y-auto">
                  <SkeletonHandoff loading={sectionLoading} skeleton={<div className="p-6"><CardSkeletonGrid count={4} /></div>}>
                    <LogsView
                      logs={logs}
                      onClear={async () => {
                        await api.clearLogs();
                        setLogs([]);
                      }}
                    />
                  </SkeletonHandoff>
                </div>
              )}

              {(nav === "browser" || nav === "x11") && (
                <div className="flex h-full items-center justify-center p-8">
                  <div className="rounded-2xl border border-[var(--t-border)] bg-[var(--t-surface)] px-10 py-8 text-center shadow-xs">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--t-border)] bg-[var(--t-surface-elevated)]">
                      {nav === "browser" ? (
                        <ProtocolIcon protocol="browser" className="h-6 w-6" />
                      ) : (
                        <Monitor className="h-6 w-6 text-[var(--t-text)]" />
                      )}
                    </div>
                    <h2 className="mt-3 text-base font-semibold text-[var(--t-text)]">
                      {nav === "browser" ? "Integrated Browser" : "X11 Server"}
                    </h2>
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
                  <div className="mx-auto max-w-3xl space-y-5">
                    <h1 className="text-lg font-semibold text-[var(--t-text)]">
                      Settings
                    </h1>

                    {/* App UI Theme */}
                    <div className="flex items-center justify-between rounded-xl border border-[var(--t-border)] bg-[var(--t-surface)] px-5 py-4 text-xs shadow-xs">
                      <span className="font-semibold text-[var(--t-text)]">
                        Workspace Theme
                      </span>
                      <div className="flex items-center gap-2.5">
                        <span className="text-[var(--t-text-secondary)]">
                          {theme === "dark" ? "Dark" : "Light"}
                        </span>
                        <SquashToggle
                          checked={theme === "dark"}
                          onChange={() => void toggleTheme()}
                          ariaLabel="Toggle UI theme"
                        />
                      </div>
                    </div>

                    {/* Always-Dark Terminal Theme Picker */}
                    <div className="rounded-xl border border-[var(--t-border)] bg-[var(--t-surface)] p-5 shadow-xs">
                      <div className="mb-3 flex items-center justify-between">
                        <h2 className="text-xs font-semibold text-[var(--t-text)]">
                          Terminal Color Theme (Always Dark)
                        </h2>
                        <span className="font-mono text-[11px] text-[var(--t-text-muted)]">
                          {getTerminalTheme(terminalThemeId).name}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                        {TERMINAL_THEMES.map((preset) => {
                          const selected = preset.id === terminalThemeId;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => void selectTerminalTheme(preset.id)}
                              className={`flex flex-col rounded-xl border p-2.5 text-left transition ${
                                selected
                                  ? "border-[var(--t-accent)] ring-2 ring-[var(--t-accent)]/25"
                                  : "border-[var(--t-border)] hover:border-[var(--t-border-strong)]"
                              }`}
                            >
                              <div
                                className="flex h-11 w-full items-center justify-between rounded-lg px-2.5 font-mono text-[11px]"
                                style={{
                                  backgroundColor: preset.palette.background,
                                  color: preset.palette.foreground,
                                }}
                              >
                                <span>~/knitbox &gt;_</span>
                                <div className="flex gap-1">
                                  <span
                                    className="h-2.5 w-2.5 rounded-full"
                                    style={{ backgroundColor: preset.palette.red }}
                                  />
                                  <span
                                    className="h-2.5 w-2.5 rounded-full"
                                    style={{ backgroundColor: preset.palette.green }}
                                  />
                                  <span
                                    className="h-2.5 w-2.5 rounded-full"
                                    style={{ backgroundColor: preset.palette.blue }}
                                  />
                                </div>
                              </div>
                              <div className="mt-2 text-xs font-semibold text-[var(--t-text)]">
                                {preset.name}
                              </div>
                              <div className="text-[10px] text-[var(--t-text-muted)]">
                                {preset.source}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* System & Persistence Info */}
                    <div className="rounded-xl border border-[var(--t-border)] bg-[var(--t-surface)] p-5 text-xs shadow-xs">
                      <dl className="space-y-3">
                        <div className="flex justify-between gap-4">
                          <dt className="text-[var(--t-text-muted)]">Version</dt>
                          <dd className="font-mono text-[var(--t-text)]">
                            {appInfo?.version ?? "0.1.0"}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-4">
                          <dt className="text-[var(--t-text-muted)]">cloudflared</dt>
                          <dd className="truncate font-mono text-[var(--t-text)]">
                            {cfStatus?.cloudflaredFound
                              ? cfStatus.cloudflaredVersion ?? cfStatus.cloudflaredPath
                              : "Not detected"}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-4">
                          <dt className="text-[var(--t-text-muted)]">WARP CLI</dt>
                          <dd className="truncate font-mono text-[var(--t-text)]">
                            {cfStatus?.warpFound ? cfStatus.warpStatusText : "Not installed"}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-4">
                          <dt className="text-[var(--t-text-muted)]">Data Directory</dt>
                          <dd className="truncate font-mono text-[var(--t-accent)]">
                            {appInfo?.dataDir ?? "..."}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-4">
                          <dt className="text-[var(--t-text-muted)]">Database</dt>
                          <dd className="truncate font-mono text-[var(--t-text-secondary)]">
                            {appInfo?.dbPath ?? "..."} (Schema v3)
                          </dd>
                        </div>
                        <div className="flex justify-between gap-4">
                          <dt className="text-[var(--t-text-muted)]">License</dt>
                          <dd className="font-mono text-[var(--t-text)]">GPL-3.0</dd>
                        </div>
                      </dl>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      <HostDrawer
        open={drawerOpen}
        initial={editingHost}
        prefillAddress={prefillAddress}
        groups={groups}
        onClose={() => {
          setDrawerOpen(false);
          setEditingHost(null);
          setPrefillAddress("");
        }}
        onSave={handleSaveHost}
      />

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

function MenuItem({
  label,
  icon,
  onClick,
}: {
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--t-text)] hover:bg-[var(--t-hover)]"
    >
      {icon && <span className="text-[var(--t-text-secondary)]">{icon}</span>}
      <span className="truncate">{label}</span>
    </button>
  );
}
