import { useEffect, useRef, useState } from "react";
import { Channel } from "@tauri-apps/api/core";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Plug, RefreshCw, Unplug } from "lucide-react";
import { api } from "../api";
import { getTerminalTheme } from "../data/terminalThemes";
import type { SerialPortInfoItem } from "../types";
import { ProtocolIcon } from "./icons/BrandIcons";

interface SerialViewProps {
  initialPort: string;
  active: boolean;
  terminalThemeId: string;
  onConnected?: (port: string, baud: number) => void;
}

const BAUD_RATES = [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600];

export function SerialView({
  initialPort,
  active,
  terminalThemeId,
  onConnected,
}: SerialViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const sessionRef = useRef<string | null>(null);
  const decoderRef = useRef(new TextDecoder());

  const [ports, setPorts] = useState<SerialPortInfoItem[]>([]);
  const [selectedPort, setSelectedPort] = useState(initialPort || "COM3");
  const [baudRate, setBaudRate] = useState(115200);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preset = getTerminalTheme(terminalThemeId);

  const scanPorts = async () => {
    try {
      const list = await api.listSerialPorts();
      setPorts(list);
      if (list.length > 0 && !list.some((p) => p.portName === selectedPort)) {
        setSelectedPort(list[0].portName);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void scanPorts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    term.open(el);
    requestAnimationFrame(() => fit.fit());
    term.writeln("\x1b[90mSelect a COM port and baud rate above, then click Connect.\x1b[0m");

    term.onData((data) => {
      if (sessionRef.current) {
        void api.serialWrite(sessionRef.current, data);
      }
    });

    const ro = new ResizeObserver(() => fitRef.current?.fit());
    ro.observe(el);

    return () => {
      ro.disconnect();
      if (sessionRef.current) {
        void api.serialClose(sessionRef.current);
        sessionRef.current = null;
      }
      term.dispose();
      termRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleConnect = async () => {
    setError(null);
    if (sessionRef.current) {
      await api.serialClose(sessionRef.current);
      sessionRef.current = null;
      setConnected(false);
      return;
    }

    try {
      const onData = new Channel<ArrayBuffer>();
      onData.onmessage = (buf) => {
        const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
        termRef.current?.write(decoderRef.current.decode(bytes, { stream: true }));
      };
      const sid = await api.serialConnect(selectedPort, baudRate, onData);
      sessionRef.current = sid;
      setConnected(true);
      termRef.current?.writeln(
        `\r\n\x1b[32m[Connected ${selectedPort} @ ${baudRate} baud]\x1b[0m`,
      );
      termRef.current?.focus();
      onConnected?.(selectedPort, baudRate);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      className="flex h-full w-full flex-col"
      style={{ backgroundColor: preset.palette.background ?? "#141724" }}
    >
      <div className="flex h-[42px] shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-black/25 px-3 text-xs text-slate-200">
        <div className="flex items-center gap-2">
          <ProtocolIcon protocol="serial" className="h-4 w-4" />
          <select
            disabled={connected}
            value={selectedPort}
            onChange={(e) => setSelectedPort(e.target.value)}
            className="rounded-md border border-white/15 bg-[#121521] px-2 py-1 text-xs text-white outline-none"
          >
            {ports.length === 0 && <option value={selectedPort}>{selectedPort}</option>}
            {ports.map((p) => (
              <option key={p.portName} value={p.portName}>
                {p.portName} — {p.description}
              </option>
            ))}
          </select>
          <select
            disabled={connected}
            value={baudRate}
            onChange={(e) => setBaudRate(Number(e.target.value))}
            className="rounded-md border border-white/15 bg-[#121521] px-2 py-1 font-mono text-xs text-white outline-none"
          >
            {BAUD_RATES.map((b) => (
              <option key={b} value={b}>
                {b} baud
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={connected}
            onClick={() => void scanPorts()}
            title="Refresh COM ports"
            className="rounded-md border border-white/15 bg-white/8 p-1.5 text-slate-200 hover:bg-white/15 disabled:opacity-40"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => void handleConnect()}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold text-white ${
            connected
              ? "bg-rose-600 hover:bg-rose-500"
              : "bg-[#1085ee] hover:bg-[#2693ff]"
          }`}
        >
          {connected ? (
            <>
              <Unplug className="h-3.5 w-3.5" />
              Disconnect
            </>
          ) : (
            <>
              <Plug className="h-3.5 w-3.5" />
              Connect
            </>
          )}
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
