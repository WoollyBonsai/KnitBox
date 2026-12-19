import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  ClipboardPaste,
  KeyRound,
  Keyboard,
  Lock,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCw,
  User,
} from "lucide-react";
import { api } from "../api";
import { CloudflareIcon, ProtocolIcon } from "./icons/BrandIcons";
import { ProgressButton } from "./motion/primitives";

type VncFrameEvent =
  | { kind: "resolution"; sessionId: string; width: number; height: number }
  | {
      kind: "rawRect";
      sessionId: string;
      x: number;
      y: number;
      width: number;
      height: number;
      rgbaB64: string;
    }
  | {
      kind: "jpegRect";
      sessionId: string;
      x: number;
      y: number;
      width: number;
      height: number;
      jpegB64: string;
    }
  | {
      kind: "copyRect";
      sessionId: string;
      dstX: number;
      dstY: number;
      srcX: number;
      srcY: number;
      width: number;
      height: number;
    }
  | { kind: "error"; sessionId: string; message: string }
  | { kind: "closed"; sessionId: string };

interface VncViewProps {
  hostId?: string;
  tunnelSessionKey?: string;
  targetHost: string;
  targetPort: number;
  displayHostname: string;
  displayPort?: number;
  initialUsername: string;
  tunneled: boolean;
  active: boolean;
  onPasswordSaved?: () => void;
  onConnected?: () => void;
}

function decodeBase64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

const SPECIAL_KEYSYMS: Record<string, number> = {
  Backspace: 0xff08,
  Tab: 0xff09,
  Enter: 0xff0d,
  Pause: 0xff13,
  ScrollLock: 0xff14,
  Escape: 0xff1b,
  Delete: 0xffff,
  Home: 0xff50,
  ArrowLeft: 0xff51,
  ArrowUp: 0xff52,
  ArrowRight: 0xff53,
  ArrowDown: 0xff54,
  PageUp: 0xff55,
  PageDown: 0xff56,
  End: 0xff57,
  PrintScreen: 0xff61,
  Insert: 0xff63,
  NumLock: 0xff7f,
  F1: 0xffbe,
  F2: 0xffbf,
  F3: 0xffc0,
  F4: 0xffc1,
  F5: 0xffc2,
  F6: 0xffc3,
  F7: 0xffc4,
  F8: 0xffc5,
  F9: 0xffc6,
  F10: 0xffc7,
  F11: 0xffc8,
  F12: 0xffc9,
  ShiftLeft: 0xffe1,
  ShiftRight: 0xffe2,
  ControlLeft: 0xffe3,
  ControlRight: 0xffe4,
  CapsLock: 0xffe5,
  MetaLeft: 0xffeb,
  MetaRight: 0xffec,
  AltLeft: 0xffe9,
  AltRight: 0xffea,
};

function keyEventToX11Keysym(e: React.KeyboardEvent): number | null {
  if (SPECIAL_KEYSYMS[e.code]) return SPECIAL_KEYSYMS[e.code];
  if (SPECIAL_KEYSYMS[e.key]) return SPECIAL_KEYSYMS[e.key];
  if (e.key.length === 1) {
    const code = e.key.charCodeAt(0);
    if (code >= 0x20 && code <= 0x7e) return code;
    if (code >= 0x80) return 0x01000000 + code;
  }
  return null;
}

export function VncView({
  hostId,
  tunnelSessionKey,
  targetHost,
  targetPort,
  displayHostname,
  displayPort,
  initialUsername,
  tunneled,
  active,
  onPasswordSaved,
  onConnected,
}: VncViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sessionRef = useRef<string | null>(null);
  const disposedRef = useRef(false);
  const buttonsRef = useRef(0);
  const drawQueueRef = useRef<Promise<void>>(Promise.resolve());
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;

  const [phase, setPhase] = useState<"connecting" | "auth" | "connected" | "closed">(
    "connecting",
  );
  const [username, setUsername] = useState(initialUsername);
  const [password, setPassword] = useState("");
  const [savePassword, setSavePassword] = useState(Boolean(hostId));
  const [error, setError] = useState<string | null>(null);
  const [btnState, setBtnState] = useState<"idle" | "loading" | "done">("idle");
  const [resolution, setResolution] = useState<{ w: number; h: number }>({
    w: 1280,
    h: 720,
  });
  const [fitMode, setFitMode] = useState<"fit" | "native">("fit");
  const [connectSeq, setConnectSeq] = useState(0);

  const handleFrameEvent = useCallback((ev: VncFrameEvent) => {
    const canvas = canvasRef.current;
    if (ev.kind === "resolution") {
      setResolution({ w: ev.width, h: ev.height });
      if (canvas) {
        canvas.width = ev.width;
        canvas.height = ev.height;
      }
      return;
    }
    if (ev.kind === "rawRect") {
      drawQueueRef.current = drawQueueRef.current.then(() => {
        const c = canvasRef.current;
        if (!c || ev.width === 0 || ev.height === 0) return;
        const ctx = c.getContext("2d");
        if (!ctx) return;
        const bytes = decodeBase64Bytes(ev.rgbaB64);
        const expected = ev.width * ev.height * 4;
        if (bytes.length !== expected) return;
        const clamped = new Uint8ClampedArray(bytes.length);
        clamped.set(bytes);
        const imgData = new ImageData(clamped, ev.width, ev.height);
        ctx.putImageData(imgData, ev.x, ev.y);
      });
      return;
    }
    if (ev.kind === "jpegRect") {
      drawQueueRef.current = drawQueueRef.current.then(async () => {
        const c = canvasRef.current;
        if (!c || ev.width === 0 || ev.height === 0) return;
        const ctx = c.getContext("2d");
        if (!ctx) return;
        const bytes = decodeBase64Bytes(ev.jpegB64);
        const blobBytes = new Uint8Array(bytes.length);
        blobBytes.set(bytes);
        const blob = new Blob([blobBytes], { type: "image/jpeg" });
        const bitmap = await createImageBitmap(blob);
        ctx.drawImage(bitmap, ev.x, ev.y, ev.width, ev.height);
        bitmap.close();
      });
      return;
    }
    if (ev.kind === "copyRect") {
      drawQueueRef.current = drawQueueRef.current.then(() => {
        const c = canvasRef.current;
        if (!c || ev.width === 0 || ev.height === 0) return;
        const ctx = c.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(
          c,
          ev.srcX,
          ev.srcY,
          ev.width,
          ev.height,
          ev.dstX,
          ev.dstY,
          ev.width,
          ev.height,
        );
      });
      return;
    }
    if (ev.kind === "error") {
      setError(ev.message);
      setPhase("closed");
      return;
    }
    if (ev.kind === "closed") {
      sessionRef.current = null;
      setPhase((prev) => (prev === "auth" ? prev : "closed"));
    }
  }, []);

  const startConnection = useCallback(
    async (
      creds: { username?: string; password?: string } | undefined,
      bufferMap: Map<string, VncFrameEvent[]>,
    ) => {
      setPhase("connecting");
      setError(null);
      setBtnState("loading");
      try {
        if (sessionRef.current) {
          await api.closeVnc(sessionRef.current).catch(() => {});
          sessionRef.current = null;
        }
        const sid = await api.connectVnc({
          hostId,
          tunnelSessionKey,
          host: targetHost,
          port: targetPort,
          username: creds?.username?.trim() || undefined,
          password: creds?.password || undefined,
        });
        if (disposedRef.current) {
          void api.closeVnc(sid);
          return;
        }
        sessionRef.current = sid;
        setBtnState("done");
        setPhase("connected");

        const queued = bufferMap.get(sid);
        if (queued?.length) {
          bufferMap.delete(sid);
          for (const item of queued) {
            handleFrameEvent(item);
          }
        }
        onConnectedRef.current?.();
        void api.vncRefresh(sid).catch(() => {});
      } catch (err) {
        if (disposedRef.current) return;
        const msg = String(err);
        setBtnState("idle");
        if (msg.includes("AUTH_REQUIRED:")) {
          setError(msg.replace("AUTH_REQUIRED:", "").trim());
          setPhase("auth");
        } else {
          setError(msg);
          setPhase("closed");
        }
      }
    },
    [hostId, tunnelSessionKey, targetHost, targetPort, handleFrameEvent],
  );

  useEffect(() => {
    disposedRef.current = false;
    const bufferMap = new Map<string, VncFrameEvent[]>();
    let activeUnlisten: (() => void) | undefined;

    const init = async () => {
      activeUnlisten = await listen<VncFrameEvent>("vnc-event", (event) => {
        const p = event.payload;
        if (!sessionRef.current) {
          const list = bufferMap.get(p.sessionId) ?? [];
          list.push(p);
          bufferMap.set(p.sessionId, list);
          return;
        }
        if (p.sessionId === sessionRef.current) {
          handleFrameEvent(p);
        }
      });

      await startConnection(
        password
          ? { username: username.trim() || undefined, password }
          : { username: username.trim() || undefined },
        bufferMap,
      );
    };

    void init();

    return () => {
      disposedRef.current = true;
      activeUnlisten?.();
      if (sessionRef.current) {
        void api.closeVnc(sessionRef.current);
        sessionRef.current = null;
      }
    };
    // Re-run only on reconnect sequence or target change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetHost, targetPort, connectSeq]);

  useEffect(() => {
    if (active && phase === "connected") {
      canvasRef.current?.focus();
    }
  }, [active, phase]);

  const toCanvasCoords = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    const rx = (clientX - rect.left) / rect.width;
    const ry = (clientY - rect.top) / rect.height;
    const x = Math.max(0, Math.min(canvas.width - 1, Math.round(rx * canvas.width)));
    const y = Math.max(0, Math.min(canvas.height - 1, Math.round(ry * canvas.height)));
    return { x, y };
  };

  const mapMouseButtons = (domButtons: number) => {
    let mask = 0;
    if (domButtons & 1) mask |= 1; // Left
    if (domButtons & 4) mask |= 2; // Middle
    if (domButtons & 2) mask |= 4; // Right
    return mask;
  };

  const sendPointerEvent = (clientX: number, clientY: number, domButtons: number) => {
    const sid = sessionRef.current;
    if (!sid || phase !== "connected") return;
    const { x, y } = toCanvasCoords(clientX, clientY);
    buttonsRef.current = mapMouseButtons(domButtons);
    void api.vncPointer(sid, x, y, buttonsRef.current).catch(() => {});
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const sid = sessionRef.current;
    if (!sid || phase !== "connected") return;
    e.preventDefault();
    const { x, y } = toCanvasCoords(e.clientX, e.clientY);
    const wheelBit = e.deltaY < 0 ? 8 : 16;
    const base = buttonsRef.current;
    void api.vncPointer(sid, x, y, base | wheelBit).catch(() => {});
    void api.vncPointer(sid, x, y, base).catch(() => {});
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const sid = sessionRef.current;
    if (!sid || phase !== "connected") return;
    const keysym = keyEventToX11Keysym(e);
    if (keysym !== null) {
      e.preventDefault();
      void api.vncKey(sid, keysym, true).catch(() => {});
    }
  };

  const handleKeyUp = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const sid = sessionRef.current;
    if (!sid || phase !== "connected") return;
    const keysym = keyEventToX11Keysym(e);
    if (keysym !== null) {
      e.preventDefault();
      void api.vncKey(sid, keysym, false).catch(() => {});
    }
  };

  const sendCtrlAltDel = async () => {
    const sid = sessionRef.current;
    if (!sid || phase !== "connected") return;
    const ctrl = 0xffe3;
    const alt = 0xffe9;
    const del = 0xffff;
    await api.vncKey(sid, ctrl, true);
    await api.vncKey(sid, alt, true);
    await api.vncKey(sid, del, true);
    await api.vncKey(sid, del, false);
    await api.vncKey(sid, alt, false);
    await api.vncKey(sid, ctrl, false);
  };

  const pasteClipboard = async () => {
    const sid = sessionRef.current;
    if (!sid || phase !== "connected") return;
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        await api.vncClipboard(sid, text);
      }
    } catch {
      // Clipboard API may fail if not focused; ignore gracefully
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (hostId && savePassword && password) {
      await api.saveHostPassword(hostId, password).catch(() => {});
      onPasswordSaved?.();
    }
    setConnectSeq((c) => c + 1);
  };

  const endpointLabel = displayPort
    ? `${displayHostname}:${displayPort}`
    : displayHostname;

  return (
    <div className="flex h-full flex-col bg-[#0d1117] text-slate-100">
      {/* Slim VNC control toolbar */}
      <div className="flex shrink-0 items-center justify-between border-b border-slate-800 bg-[#121721] px-3 py-1.5 text-xs">
        <div className="flex items-center gap-2">
          <ProtocolIcon protocol="vnc" className="h-4 w-4" />
          <span className="font-semibold text-slate-200">{endpointLabel}</span>
          {tunneled && (
            <span className="inline-flex items-center gap-1 rounded-full bg-orange-500/15 px-2 py-0.5 text-[11px] font-medium text-orange-300">
              <CloudflareIcon className="h-3 w-3" />
              Cloudflare Tunnel
            </span>
          )}
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              phase === "connected"
                ? "bg-emerald-500/15 text-emerald-300"
                : phase === "connecting"
                  ? "bg-amber-500/15 text-amber-300"
                  : "bg-rose-500/15 text-rose-300"
            }`}
          >
            {phase === "connected"
              ? `${resolution.w}×${resolution.h}`
              : phase === "connecting"
                ? "Connecting…"
                : phase === "auth"
                  ? "Auth Required"
                  : "Disconnected"}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {phase === "connected" && (
            <>
              <button
                type="button"
                onClick={() =>
                  setFitMode((m) => (m === "fit" ? "native" : "fit"))
                }
                title="Toggle Fit vs 1:1 Scale"
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
              >
                {fitMode === "fit" ? (
                  <Maximize2 className="h-3.5 w-3.5" />
                ) : (
                  <Minimize2 className="h-3.5 w-3.5" />
                )}
                {fitMode === "fit" ? "Fit" : "1:1"}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (sessionRef.current) {
                    void api.vncRefresh(sessionRef.current);
                  }
                }}
                title="Refresh Screen"
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
              <button
                type="button"
                onClick={() => void sendCtrlAltDel()}
                title="Send Ctrl+Alt+Del"
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
              >
                <Keyboard className="h-3.5 w-3.5" />
                Ctrl+Alt+Del
              </button>
              <button
                type="button"
                onClick={() => void pasteClipboard()}
                title="Send Local Clipboard to Remote"
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                Clipboard
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setConnectSeq((c) => c + 1)}
            title="Reconnect VNC"
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
          >
            <RotateCw className="h-3.5 w-3.5" />
            Reconnect
          </button>
        </div>
      </div>

      {/* Main VNC Canvas / Overlay Viewport */}
      <div
        className={`relative flex-1 ${
          fitMode === "native"
            ? "overflow-auto p-3"
            : "flex items-center justify-center overflow-hidden p-2"
        }`}
      >
        <canvas
          ref={canvasRef}
          width={resolution.w}
          height={resolution.h}
          tabIndex={0}
          onContextMenu={(e) => e.preventDefault()}
          onPointerMove={(e) => sendPointerEvent(e.clientX, e.clientY, e.buttons)}
          onPointerDown={(e) => {
            e.currentTarget.focus();
            e.currentTarget.setPointerCapture(e.pointerId);
            sendPointerEvent(e.clientX, e.clientY, e.buttons);
          }}
          onPointerUp={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
            sendPointerEvent(e.clientX, e.clientY, e.buttons);
          }}
          onWheel={handleWheel}
          onKeyDown={handleKeyDown}
          onKeyUp={handleKeyUp}
          className={`rounded border border-slate-800 bg-black shadow-2xl outline-none focus:ring-1 focus:ring-sky-500/50 ${
            fitMode === "fit"
              ? "max-h-full max-w-full object-contain"
              : "block"
          }`}
        />

        {phase === "connecting" && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/70 backdrop-blur-xs">
            <div className="rounded-xl border border-slate-700 bg-[#151b26] px-6 py-4 text-center shadow-xl">
              <div className="mx-auto mb-2 h-6 w-6 animate-spin rounded-full border-2 border-sky-400 border-t-transparent" />
              <div className="text-sm font-semibold text-slate-100">
                Connecting to VNC…
              </div>
              <div className="mt-0.5 font-mono text-xs text-slate-400">
                {targetHost}:{targetPort}
              </div>
            </div>
          </div>
        )}

        {phase === "auth" && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
            <form
              onSubmit={handleAuthSubmit}
              className="w-full max-w-sm rounded-2xl border border-slate-700 bg-[#151b26] p-6 shadow-2xl"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
                  <KeyRound className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">
                    VNC Authentication
                  </h3>
                  <p className="text-xs text-slate-400">{endpointLabel}</p>
                </div>
              </div>

              {error && (
                <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  {error}
                </div>
              )}

              <div className="mt-4 space-y-3">
                <div>
                  <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-300">
                    <Lock className="h-3.5 w-3.5" />
                    VNC Password
                  </label>
                  <input
                    type="password"
                    autoFocus
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter VNC password"
                    className="w-full rounded-lg border border-slate-700 bg-[#0d1117] px-3 py-2 text-sm text-white outline-none focus:border-sky-500"
                  />
                </div>

                <div>
                  <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-400">
                    <User className="h-3.5 w-3.5" />
                    Username (Apple ARD only, optional)
                  </label>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Leave blank for standard VNC"
                    className="w-full rounded-lg border border-slate-700 bg-[#0d1117] px-3 py-2 text-sm text-white outline-none focus:border-sky-500"
                  />
                </div>

                {hostId && (
                  <label className="flex items-center gap-2 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={savePassword}
                      onChange={(e) => setSavePassword(e.target.checked)}
                      className="rounded border-slate-600"
                    />
                    Save VNC password securely (Windows DPAPI)
                  </label>
                )}
              </div>

              <div className="mt-5 flex justify-end">
                <ProgressButton
                  type="submit"
                  status={btnState}
                  idleLabel="Connect VNC"
                  loadingLabel="Authenticating…"
                  doneLabel="Connected"
                  className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500"
                />
              </div>
            </form>
          </div>
        )}

        {phase === "closed" && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
            <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#151b26] p-6 text-center shadow-2xl">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400">
                <ProtocolIcon protocol="vnc" className="h-6 w-6" />
              </div>
              <h3 className="mt-3 text-sm font-bold text-white">
                VNC Connection Closed
              </h3>
              <p className="mt-1.5 text-xs text-rose-300">
                {error || "The remote VNC server ended the session."}
              </p>
              <button
                type="button"
                onClick={() => setConnectSeq((c) => c + 1)}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500"
              >
                <RotateCw className="h-3.5 w-3.5" />
                Reconnect
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
