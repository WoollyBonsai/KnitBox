import { useEffect, useRef, useState } from "react";
import { Channel } from "@tauri-apps/api/core";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { RotateCw } from "lucide-react";
import { api } from "../api";
import { getTerminalTheme } from "../data/terminalThemes";
import { CloudflareIcon, ProtocolIcon } from "./icons/BrandIcons";

interface TelnetViewProps {
  targetHost: string;
  targetPort: number;
  displayHostname: string;
  displayPort?: number;
  tunneled: boolean;
  active: boolean;
  terminalThemeId: string;
  onRestartTunnel?: () => Promise<{ host: string; port: number }>;
  onConnected?: () => void;
}

export function TelnetView({
  targetHost,
  targetPort,
  displayHostname,
  displayPort,
  tunneled,
  active,
  terminalThemeId,
  onRestartTunnel,
  onConnected,
}: TelnetViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const sessionRef = useRef<string | null>(null);
  const decoderRef = useRef(new TextDecoder());
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;

  const [status, setStatus] = useState<"connecting" | "connected" | "error">("connecting");
  const [error, setError] = useState<string | null>(null);
  const [connectSeq, setConnectSeq] = useState(0);

  const preset = getTerminalTheme(terminalThemeId);

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = preset.palette;
    }
  }, [preset]);

  useEffect(() => {
    if (active && fitRef.current) {
      requestAnimationFrame(() => {
        fitRef.current?.fit();
        termRef.current?.focus();
      });
    }
  }, [active]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let disposed = false;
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
    requestAnimationFrame(() => {
      if (!disposed) fit.fit();
    });

    term.onData((data) => {
      if (sessionRef.current) {
        void api.telnetWrite(sessionRef.current, data);
      }
    });

    const connect = async () => {
      setStatus("connecting");
      setError(null);
      try {
        let host = targetHost;
        let port = targetPort;
        if (connectSeq > 0 && tunneled && onRestartTunnel) {
          const restarted = await onRestartTunnel();
          host = restarted.host;
          port = restarted.port;
        }
        const onData = new Channel<ArrayBuffer>();
        onData.onmessage = (buf) => {
          if (disposed) return;
          const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
          term.write(decoderRef.current.decode(bytes, { stream: true }));
        };
        const sid = await api.telnetConnect(host, port, onData);
        if (disposed) {
          await api.telnetClose(sid);
          return;
        }
        sessionRef.current = sid;
        setStatus("connected");
        onConnectedRef.current?.();
        term.focus();
      } catch (err) {
        if (!disposed) {
          const msg = err instanceof Error ? err.message : String(err);
          setError(msg);
          setStatus("error");
          term.writeln(`\r\n\x1b[31m[Telnet error: ${msg}]\x1b[0m`);
        }
      }
    };

    void connect();

    const ro = new ResizeObserver(() => {
      if (!disposed) fitRef.current?.fit();
    });
    ro.observe(el);

    return () => {
      disposed = true;
      ro.disconnect();
      if (sessionRef.current) {
        void api.telnetClose(sessionRef.current);
        sessionRef.current = null;
      }
      term.dispose();
      termRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetHost, targetPort, connectSeq]);

  const label = displayPort ? `${displayHostname}:${displayPort}` : displayHostname;

  return (
    <div
      className="flex h-full w-full flex-col"
      style={{ backgroundColor: preset.palette.background ?? "#141724" }}
    >
      <div className="flex h-[36px] shrink-0 items-center justify-between border-b border-white/10 bg-black/25 px-3 text-xs text-slate-200">
        <div className="flex items-center gap-2 font-mono">
          <ProtocolIcon protocol="telnet" className="h-3.5 w-3.5" />
          <span className="font-semibold">{label}</span>
          {tunneled && (
            <span className="inline-flex items-center gap-1 rounded bg-white/10 px-1.5 py-0.5 text-[10px]">
              <CloudflareIcon className="h-3 w-3" />
              {targetHost}:{targetPort}
            </span>
          )}
          <span
            className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
              status === "connected"
                ? "bg-emerald-500/15 text-emerald-300"
                : status === "connecting"
                  ? "bg-amber-500/15 text-amber-300"
                  : "bg-rose-500/15 text-rose-300"
            }`}
          >
            {status}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setConnectSeq((c) => c + 1)}
          className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/8 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-white/15"
        >
          <RotateCw className="h-3 w-3" />
          Reconnect
        </button>
      </div>
      {error && (
        <div className="border-b border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200">
          {error}
        </div>
      )}
      <div ref={containerRef} className="min-h-0 flex-1 overflow-hidden p-2" />
    </div>
  );
}
