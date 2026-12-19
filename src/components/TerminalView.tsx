import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { listen } from "@tauri-apps/api/event";
import { api } from "../api";

interface TerminalViewProps {
  shellCommand: string;
  active: boolean;
  onExit?: () => void;
}

interface PtyOutputEvent {
  sessionId: string;
  data: string;
}

interface PtyExitEvent {
  sessionId: string;
}

export function TerminalView({ shellCommand, active, onExit }: TerminalViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const sessionRef = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exited, setExited] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let disposed = false;
    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13.5,
      lineHeight: 1.28,
      fontFamily: '"Cascadia Mono", "JetBrains Mono", Consolas, monospace',
      theme: {
        background: "#0e111a",
        foreground: "#e6eaf5",
        cursor: "#00d1a8",
        cursorAccent: "#0e111a",
        selectionBackground: "#2f3d63",
        black: "#1a2030",
        red: "#ff6b6b",
        green: "#00d1a8",
        yellow: "#f5b942",
        blue: "#5b8cff",
        magenta: "#c792ea",
        cyan: "#4fd1c5",
        white: "#e6eaf5",
        brightBlack: "#5f6b8a",
        brightRed: "#ff8787",
        brightGreen: "#38e8c6",
        brightYellow: "#ffd166",
        brightBlue: "#82aaff",
        brightMagenta: "#d8b4fe",
        brightCyan: "#7ee8de",
        brightWhite: "#ffffff",
      },
    });

    const fit = new FitAddon();
    fitRef.current = fit;
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    term.open(el);

    requestAnimationFrame(() => {
      if (!disposed) fit.fit();
    });

    let unlistenOutput: (() => void) | null = null;
    let unlistenExit: (() => void) | null = null;

    const init = async () => {
      try {
        unlistenOutput = await listen<PtyOutputEvent>("pty-output", (event) => {
          if (event.payload.sessionId === sessionRef.current) {
            term.write(event.payload.data);
          }
        });

        unlistenExit = await listen<PtyExitEvent>("pty-exit", (event) => {
          if (event.payload.sessionId === sessionRef.current) {
            term.writeln("\r\n\x1b[90m[Session exited]\x1b[0m");
            setExited(true);
            sessionRef.current = null;
            onExit?.();
          }
        });

        const cols = term.cols || 80;
        const rows = term.rows || 24;
        const sid = await api.spawnLocalPty(shellCommand, cols, rows);
        if (disposed) {
          await api.closePty(sid);
          return;
        }
        sessionRef.current = sid;

        term.onData((data) => {
          if (sessionRef.current) {
            void api.writePty(sessionRef.current, data);
          }
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
      }
    };

    void init();

    const resizeObserver = new ResizeObserver(() => {
      if (disposed || !fitRef.current) return;
      try {
        fitRef.current.fit();
        if (sessionRef.current) {
          void api.resizePty(sessionRef.current, term.cols, term.rows);
        }
      } catch {
        // Ignore transient resize errors while tab is hidden
      }
    });
    resizeObserver.observe(el);

    return () => {
      disposed = true;
      resizeObserver.disconnect();
      unlistenOutput?.();
      unlistenExit?.();
      if (sessionRef.current) {
        const sid = sessionRef.current;
        sessionRef.current = null;
        void api.closePty(sid);
      }
      term.dispose();
    };
  }, [shellCommand]);

  useEffect(() => {
    if (active && fitRef.current) {
      requestAnimationFrame(() => {
        try {
          fitRef.current?.fit();
        } catch {
          // ignore
        }
      });
    }
  }, [active]);

  if (error) {
    return (
      <div className="flex h-full items-center justify-center bg-[#0e111a] p-6">
        <div className="max-w-md rounded-xl border border-[#ef5350]/40 bg-[#1a2030] p-5 text-sm">
          <div className="font-semibold text-[#ff8787]">Failed to start terminal</div>
          <p className="mt-2 font-mono text-xs text-[#8c96b2]">{error}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full bg-[#0e111a]">
      <div ref={containerRef} className="h-full w-full" />
      {exited && (
        <div className="pointer-events-none absolute right-4 bottom-3 rounded-md border border-[#283148] bg-[#1a2030]/95 px-3 py-1 text-xs text-[#8c96b2]">
          Process ended — close this tab or open a new shell
        </div>
      )}
    </div>
  );
}
