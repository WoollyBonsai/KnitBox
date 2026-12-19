import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { listen } from "@tauri-apps/api/event";
import { api } from "../api";
import type { ThemeMode } from "../types";

interface TerminalViewProps {
  shellCommand: string;
  active: boolean;
  theme: ThemeMode;
  onExit?: () => void;
}

const DARK_TERM = {
  background: "#12151e",
  foreground: "#e8ecf4",
  cursor: "#1890ff",
  cursorAccent: "#12151e",
  selectionBackground: "#2c3d66",
  black: "#1b1f2c",
  red: "#f05a5b",
  green: "#22c55e",
  yellow: "#f5b942",
  blue: "#3ca0ff",
  magenta: "#c084fc",
  cyan: "#2dd4bf",
  white: "#e8ecf4",
};

const LIGHT_TERM = {
  background: "#ffffff",
  foreground: "#161923",
  cursor: "#1085ee",
  cursorAccent: "#ffffff",
  selectionBackground: "#cfe4fb",
  black: "#161923",
  red: "#dc2626",
  green: "#16a34a",
  yellow: "#d97706",
  blue: "#1085ee",
  magenta: "#9333ea",
  cyan: "#0d9488",
  white: "#f3f5f8",
};

export function TerminalView({
  shellCommand,
  active,
  theme,
  onExit,
}: TerminalViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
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
      theme: theme === "dark" ? DARK_TERM : LIGHT_TERM,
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
        // ignore transient errors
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
      termRef.current.options.theme = theme === "dark" ? DARK_TERM : LIGHT_TERM;
    }
  }, [theme]);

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
      <div className="flex h-full items-center justify-center bg-[var(--t-canvas)] p-6">
        <div className="max-w-md rounded-xl border border-[var(--t-danger)]/40 bg-[var(--t-surface)] p-5 text-sm shadow-sm">
          <div className="font-semibold text-[var(--t-danger)]">
            Failed to start terminal
          </div>
          <p className="mt-2 font-mono text-xs text-[var(--t-text-secondary)]">
            {error}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="relative h-full w-full"
      style={{ backgroundColor: theme === "dark" ? "#12151e" : "#ffffff" }}
    >
      <div ref={containerRef} className="h-full w-full" />
      {exited && (
        <div className="pointer-events-none absolute right-4 bottom-3 rounded-lg border border-[var(--t-border)] bg-[var(--t-surface)] px-3 py-1.5 text-xs text-[var(--t-text-secondary)] shadow-md">
          Process ended — close this tab or open a new shell
        </div>
      )}
    </div>
  );
}
