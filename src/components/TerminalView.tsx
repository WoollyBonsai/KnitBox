import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { listen } from "@tauri-apps/api/event";
import { api } from "../api";
import { getTerminalTheme } from "../data/terminalThemes";

interface TerminalViewProps {
  shellCommand: string;
  active: boolean;
  terminalThemeId: string;
  onExit?: () => void;
}

export function TerminalView({
  shellCommand,
  active,
  terminalThemeId,
  onExit,
}: TerminalViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const sessionRef = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exited, setExited] = useState(false);

  const preset = getTerminalTheme(terminalThemeId);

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

    let unlistenOutput: (() => void) | null = null;
    let unlistenExit: (() => void) | null = null;

    const init = async () => {
      try {
        unlistenOutput = await listen<{ sessionId: string; data: string }>(
          "pty-output",
          (event) => {
            if (event.payload.sessionId === sessionRef.current) {
              term.write(event.payload.data);
            }
          },
        );
        unlistenExit = await listen<{ sessionId: string }>(
          "pty-exit",
          (event) => {
            if (event.payload.sessionId === sessionRef.current) {
              term.writeln("\r\n\x1b[90m[Session exited]\x1b[0m");
              setExited(true);
              sessionRef.current = null;
              onExit?.();
            }
          },
        );

        const sid = await api.spawnLocalPty(
          shellCommand,
          term.cols || 80,
          term.rows || 24,
        );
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
        setError(err instanceof Error ? err.message : String(err));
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
        // ignore transient resize errors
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
      termRef.current = null;
    };
  }, [shellCommand]);

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = preset.palette;
    }
  }, [preset]);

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
      <div className="flex h-full items-center justify-center bg-[#141724] p-6">
        <div className="max-w-md rounded-xl border border-[#f87171]/40 bg-[#1b1f2e] p-5 text-sm text-[#f0f3fa]">
          <div className="font-semibold text-[#fca5a5]">Failed to start terminal</div>
          <p className="mt-2 font-mono text-xs text-[#a6aec5]">{error}</p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="relative h-full w-full"
      style={{ backgroundColor: preset.palette.background ?? "#141724" }}
    >
      <div ref={containerRef} className="h-full w-full" />
      {exited && (
        <div className="pointer-events-none absolute right-4 bottom-3 rounded-lg border border-white/15 bg-[#1b1f2e]/95 px-3 py-1.5 text-xs text-[#a6aec5] shadow-md">
          Session ended
        </div>
      )}
    </div>
  );
}
