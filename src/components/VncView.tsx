import { useCallback, useEffect, useRef, useState } from "react";
import { Channel } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Camera,
  ChevronDown,
  ClipboardPaste,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  Keyboard,
  Lock,
  LockOpen,
  Maximize,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCw,
  Settings2,
  SlidersHorizontal,
  Unlock,
  User,
  Wifi,
} from "lucide-react";
import { api } from "../api";
import { CloudflareIcon, ProtocolIcon } from "./icons/BrandIcons";
import { OriginMenu, ProgressButton } from "./motion/primitives";

const FRAME_RESOLUTION = 1;
const FRAME_RAW_RECT = 2;
const FRAME_JPEG_RECT = 3;
const FRAME_COPY_RECT = 4;
const FRAME_ERROR = 5;
const FRAME_CLOSED = 6;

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
  initialAutoReconnect?: boolean;
  onRestartTunnel?: () => Promise<{ host: string; port: number }>;
  onPasswordSaved?: () => void;
  onConnected?: () => void;
}

interface GpuBlitter {
  mode: "webgl2" | "2d";
  rendererName: string;
  resize: (width: number, height: number) => void;
  drawRawRgba: (
    x: number,
    y: number,
    width: number,
    height: number,
    rgba: Uint8Array,
  ) => void;
  drawBitmap: (
    x: number,
    y: number,
    width: number,
    height: number,
    bitmap: ImageBitmap,
  ) => void;
  copyRect: (
    dstX: number,
    dstY: number,
    srcX: number,
    srcY: number,
    width: number,
    height: number,
  ) => void;
  dispose: () => void;
}

function summarizeGpuRenderer(raw: string): string {
  if (!raw) return "Hardware GPU";
  const paren = raw.match(
    /^ANGLE\s*\([^,]+,\s*([^,(]+?)(?:\s*\(0x|\s*Direct3D|\s*vs_|\))/i,
  );
  if (paren?.[1]) return paren[1].trim();
  const concise = raw.replace(/\s*\(0x[0-9a-f]+\)/gi, "").trim();
  return concise.length > 30 ? `${concise.slice(0, 27)}…` : concise;
}

function createGpuBlitter(
  canvas: HTMLCanvasElement,
  onPresent?: () => void,
): GpuBlitter | null {
  canvas.width = canvas.width || 1280;
  canvas.height = canvas.height || 720;
  const gl = canvas.getContext("webgl2", {
    powerPreference: "high-performance",
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    desynchronized: true,
    preserveDrawingBuffer: true,
  });

  if (gl) {
    const debugExt = gl.getExtension("WEBGL_debug_renderer_info");
    const rawRenderer = debugExt
      ? String(gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL) ?? "")
      : String(gl.getParameter(gl.RENDERER) ?? "WebGL2");

    const vsSrc = `#version 300 es
      in vec2 a_pos;
      out vec2 v_uv;
      void main() {
        gl_Position = vec4(a_pos, 0.0, 1.0);
        v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
      }`;
    const fsSrc = `#version 300 es
      precision mediump float;
      uniform sampler2D u_tex;
      in vec2 v_uv;
      out vec4 outColor;
      void main() {
        outColor = texture(u_tex, v_uv);
      }`;

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    const program = gl.createProgram();
    if (vs && fs && program) {
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
        const quad = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
        const vbo = gl.createBuffer();
        const vao = gl.createVertexArray();
        const tex = gl.createTexture();
        const fbo = gl.createFramebuffer();

        if (vbo && vao && tex && fbo) {
          gl.useProgram(program);
          gl.bindVertexArray(vao);
          gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
          gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
          const loc = gl.getAttribLocation(program, "a_pos");
          gl.enableVertexAttribArray(loc);
          gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

          let texW = canvas.width;
          let texH = canvas.height;
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA,
            texW,
            texH,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            null,
          );
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo);
          gl.framebufferTexture2D(
            gl.READ_FRAMEBUFFER,
            gl.COLOR_ATTACHMENT0,
            gl.TEXTURE_2D,
            tex,
            0,
          );
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);

          let rafPending = false;
          let disposed = false;

          const present = () => {
            rafPending = false;
            if (disposed || gl.isContextLost()) return;
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
            gl.viewport(0, 0, canvas.width, canvas.height);
            gl.useProgram(program);
            gl.bindVertexArray(vao);
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            onPresent?.();
          };

          const schedulePresent = () => {
            if (!rafPending && !disposed) {
              rafPending = true;
              requestAnimationFrame(present);
            }
          };

          return {
            mode: "webgl2",
            rendererName: summarizeGpuRenderer(rawRenderer),
            resize: (width: number, height: number) => {
              if (disposed || width <= 0 || height <= 0) return;
              canvas.width = width;
              canvas.height = height;
              texW = width;
              texH = height;
              gl.bindTexture(gl.TEXTURE_2D, tex);
              gl.texImage2D(
                gl.TEXTURE_2D,
                0,
                gl.RGBA,
                texW,
                texH,
                0,
                gl.RGBA,
                gl.UNSIGNED_BYTE,
                null,
              );
              schedulePresent();
            },
            drawRawRgba: (x, y, width, height, rgba) => {
              if (disposed || width <= 0 || height <= 0) return;
              if (x + width > texW || y + height > texH) return;
              gl.bindTexture(gl.TEXTURE_2D, tex);
              gl.texSubImage2D(
                gl.TEXTURE_2D,
                0,
                x,
                y,
                width,
                height,
                gl.RGBA,
                gl.UNSIGNED_BYTE,
                rgba,
              );
              schedulePresent();
            },
            drawBitmap: (x, y, width, height, bitmap) => {
              if (disposed || width <= 0 || height <= 0) return;
              if (x + width > texW || y + height > texH) return;
              gl.bindTexture(gl.TEXTURE_2D, tex);
              gl.texSubImage2D(
                gl.TEXTURE_2D,
                0,
                x,
                y,
                gl.RGBA,
                gl.UNSIGNED_BYTE,
                bitmap,
              );
              schedulePresent();
            },
            copyRect: (dstX, dstY, srcX, srcY, width, height) => {
              if (disposed || width <= 0 || height <= 0) return;
              gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo);
              gl.bindTexture(gl.TEXTURE_2D, tex);
              gl.copyTexSubImage2D(
                gl.TEXTURE_2D,
                0,
                dstX,
                dstY,
                srcX,
                srcY,
                width,
                height,
              );
              gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
              schedulePresent();
            },
            dispose: () => {
              disposed = true;
              gl.deleteFramebuffer(fbo);
              gl.deleteTexture(tex);
              gl.deleteVertexArray(vao);
              gl.deleteBuffer(vbo);
              gl.deleteProgram(program);
              gl.deleteShader(vs);
              gl.deleteShader(fs);
            },
          };
        }
      }
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      gl.deleteProgram(program);
    }
  }

  const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
  if (!ctx) return null;

  return {
    mode: "2d",
    rendererName: "2D Canvas",
    resize: (width, height) => {
      if (width > 0 && height > 0) {
        canvas.width = width;
        canvas.height = height;
      }
    },
    drawRawRgba: (x, y, width, height, rgba) => {
      if (width <= 0 || height <= 0) return;
      const clamped = new Uint8ClampedArray(rgba.length);
      clamped.set(rgba);
      ctx.putImageData(new ImageData(clamped, width, height), x, y);
      onPresent?.();
    },
    drawBitmap: (x, y, width, height, bitmap) => {
      if (width <= 0 || height <= 0) return;
      ctx.drawImage(bitmap, x, y, width, height);
      onPresent?.();
    },
    copyRect: (dstX, dstY, srcX, srcY, width, height) => {
      if (width <= 0 || height <= 0) return;
      ctx.drawImage(canvas, srcX, srcY, width, height, dstX, dstY, width, height);
      onPresent?.();
    },
    dispose: () => {},
  };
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

type KeyboardLockApi = Navigator & {
  keyboard?: {
    lock?: (keyCodes?: string[]) => Promise<void>;
    unlock?: () => void;
  };
};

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
  initialAutoReconnect = true,
  onRestartTunnel,
  onPasswordSaved,
  onConnected,
}: VncViewProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const blitterRef = useRef<GpuBlitter | null>(null);
  const sessionRef = useRef<string | null>(null);
  const disposedRef = useRef(false);
  const manualStopRef = useRef(false);
  const buttonsRef = useRef(0);
  const drawQueueRef = useRef<Promise<void>>(Promise.resolve());
  const textDecoderRef = useRef(new TextDecoder());
  const frameCounterRef = useRef(0);
  const retryCountRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const credsRef = useRef<{ username?: string; password?: string }>({
    username: initialUsername,
  });
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;

  const [phase, setPhase] = useState<
    "connecting" | "auth" | "connected" | "reconnecting" | "closed"
  >("connecting");
  const [username, setUsername] = useState(initialUsername);
  const [password, setPassword] = useState("");
  const [savePassword, setSavePassword] = useState(Boolean(hostId));
  const [error, setError] = useState<string | null>(null);
  const [btnState, setBtnState] = useState<"idle" | "loading" | "done">("idle");
  const [resolution, setResolution] = useState<{ w: number; h: number }>({
    w: 1280,
    h: 720,
  });
  const [gpuLabel, setGpuLabel] = useState<string>("Initializing GPU…");
  const [fps, setFps] = useState<number>(0);

  // Versatile VNC settings & tools
  const [fitMode, setFitMode] = useState<"fit" | "fill" | "native">("fit");
  const [viewOnly, setViewOnly] = useState(false);
  const [inputLocked, setInputLocked] = useState(false);
  const [capturePointer, setCapturePointer] = useState(false);
  const [autoReconnect, setAutoReconnect] = useState(initialAutoReconnect);
  const [keysMenuOpen, setKeysMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [retryInfo, setRetryInfo] = useState<{ attempt: number; delaySec: number } | null>(
    null,
  );

  const [connectSeq, setConnectSeq] = useState(0);
  const [liveTarget, setLiveTarget] = useState<{ host: string; port: number }>({
    host: targetHost,
    port: targetPort,
  });

  const autoReconnectRef = useRef(autoReconnect);
  autoReconnectRef.current = autoReconnect;
  const viewOnlyRef = useRef(viewOnly);
  viewOnlyRef.current = viewOnly;

  useEffect(() => {
    setLiveTarget({ host: targetHost, port: targetPort });
  }, [targetHost, targetPort]);

  // FPS meter
  useEffect(() => {
    const id = window.setInterval(() => {
      setFps(frameCounterRef.current);
      frameCounterRef.current = 0;
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Engage / release Windows low-level input grab + optional pointer lock
  const applyInputLock = useCallback(
    async (next: boolean) => {
      setInputLocked(next);
      await api.setVncInputLock(next).catch(() => {});
      const navKb = (navigator as KeyboardLockApi).keyboard;
      if (next) {
        try {
          await navKb?.lock?.();
        } catch {
          // Safe when not fullscreen
        }
        canvasRef.current?.focus();
        if (capturePointer) {
          try {
            canvasRef.current?.requestPointerLock?.();
          } catch {
            // Optional pointer lock
          }
        }
      } else {
        try {
          navKb?.unlock?.();
        } catch {
          // ignore
        }
        if (document.pointerLockElement) {
          try {
            document.exitPointerLock();
          } catch {
            // ignore
          }
        }
      }
    },
    [capturePointer],
  );

  // Sync Windows hook release hotkey (Ctrl+Alt+Home), locked system keys, and blur safety
  useEffect(() => {
    let unlistenLockState: (() => void) | undefined;
    let unlistenLockedKey: (() => void) | undefined;

    const setup = async () => {
      unlistenLockState = await listen<boolean>("vnc-input-lock-changed", (ev) => {
        if (!ev.payload) {
          setInputLocked(false);
          if (document.pointerLockElement) {
            document.exitPointerLock();
          }
        }
      });
      unlistenLockedKey = await listen<{ keysym: number; down: boolean }>(
        "vnc-locked-key",
        (ev) => {
          const sid = sessionRef.current;
          if (!sid || viewOnlyRef.current || !active) return;
          void api
            .vncKey(sid, ev.payload.keysym, ev.payload.down)
            .catch(() => {});
        },
      );
    };
    void setup();

    const onBlur = () => {
      if (inputLocked) {
        void applyInputLock(false);
      }
    };
    window.addEventListener("blur", onBlur);

    return () => {
      window.removeEventListener("blur", onBlur);
      unlistenLockState?.();
      unlistenLockedKey?.();
    };
  }, [active, inputLocked, applyInputLock]);

  useEffect(() => {
    if (!active && inputLocked) {
      void applyInputLock(false);
    }
  }, [active, inputLocked, applyInputLock]);

  // Initialize hardware-accelerated WebGL2 GPU blitter cleanly once canvas mounts
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const blitter = createGpuBlitter(canvas, () => {
      frameCounterRef.current += 1;
    });
    blitterRef.current = blitter;
    if (blitter) {
      setGpuLabel(
        blitter.mode === "webgl2" ? blitter.rendererName : "2D Hardware Canvas",
      );
    }
    return () => {
      blitter?.dispose();
      blitterRef.current = null;
    };
  }, []);

  const scheduleReconnect = useCallback((reason?: string) => {
    if (disposedRef.current || manualStopRef.current) return;
    if (!autoReconnectRef.current || retryCountRef.current >= 10) {
      if (reason) setError(reason);
      setPhase("closed");
      return;
    }
    retryCountRef.current += 1;
    const attempt = retryCountRef.current;
    const delaySec = Math.min(12, Math.round(1.5 * Math.pow(1.45, attempt - 1)));
    setRetryInfo({ attempt, delaySec });
    if (reason) setError(reason);
    setPhase("reconnecting");
    if (retryTimerRef.current) {
      window.clearTimeout(retryTimerRef.current);
    }
    retryTimerRef.current = window.setTimeout(() => {
      if (!disposedRef.current) {
        setConnectSeq((c) => c + 1);
      }
    }, delaySec * 1000);
  }, []);

  const handleBinaryFrame = useCallback(
    (raw: ArrayBuffer | Uint8Array) => {
      const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
      if (bytes.byteLength < 2) return;
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const kind = bytes[0];

      if (kind === FRAME_RESOLUTION && bytes.byteLength >= 6) {
        const width = view.getUint16(2, true);
        const height = view.getUint16(4, true);
        setResolution({ w: width, h: height });
        drawQueueRef.current = drawQueueRef.current.then(() => {
          blitterRef.current?.resize(width, height);
        });
        return;
      }

      if (kind === FRAME_RAW_RECT && bytes.byteLength >= 10) {
        const x = view.getUint16(2, true);
        const y = view.getUint16(4, true);
        const width = view.getUint16(6, true);
        const height = view.getUint16(8, true);
        const rgba = bytes.subarray(10);
        if (rgba.byteLength !== width * height * 4) return;
        drawQueueRef.current = drawQueueRef.current.then(() => {
          blitterRef.current?.drawRawRgba(x, y, width, height, rgba);
        });
        return;
      }

      if (kind === FRAME_JPEG_RECT && bytes.byteLength >= 10) {
        const x = view.getUint16(2, true);
        const y = view.getUint16(4, true);
        const width = view.getUint16(6, true);
        const height = view.getUint16(8, true);
        const jpegSlice = bytes.subarray(10);
        const copyForBlob = new Uint8Array(jpegSlice.byteLength);
        copyForBlob.set(jpegSlice);
        const blob = new Blob([copyForBlob], { type: "image/jpeg" });

        drawQueueRef.current = drawQueueRef.current.then(async () => {
          try {
            const bitmap = await createImageBitmap(blob);
            blitterRef.current?.drawBitmap(x, y, width, height, bitmap);
            bitmap.close();
          } catch {
            // Ignore malformed partial frame
          }
        });
        return;
      }

      if (kind === FRAME_COPY_RECT && bytes.byteLength >= 14) {
        const dstX = view.getUint16(2, true);
        const dstY = view.getUint16(4, true);
        const srcX = view.getUint16(6, true);
        const srcY = view.getUint16(8, true);
        const width = view.getUint16(10, true);
        const height = view.getUint16(12, true);
        drawQueueRef.current = drawQueueRef.current.then(() => {
          blitterRef.current?.copyRect(dstX, dstY, srcX, srcY, width, height);
        });
        return;
      }

      if (kind === FRAME_ERROR) {
        const message = textDecoderRef.current.decode(bytes.subarray(2));
        sessionRef.current = null;
        scheduleReconnect(message);
        return;
      }

      if (kind === FRAME_CLOSED) {
        sessionRef.current = null;
        setPhase((prev) => {
          if (prev === "auth") return prev;
          if (autoReconnectRef.current && !manualStopRef.current && !disposedRef.current) {
            scheduleReconnect();
            return "reconnecting";
          }
          return "closed";
        });
      }
    },
    [scheduleReconnect],
  );

  const connectSession = useCallback(
    async (
      host: string,
      port: number,
      creds?: { username?: string; password?: string },
    ) => {
      setPhase((p) => (p === "reconnecting" ? "reconnecting" : "connecting"));
      setBtnState("loading");
      try {
        if (sessionRef.current) {
          await api.closeVnc(sessionRef.current).catch(() => {});
          sessionRef.current = null;
        }

        const onFrame = new Channel<ArrayBuffer>();
        onFrame.onmessage = (buf) => {
          if (!disposedRef.current) {
            handleBinaryFrame(buf);
          }
        };

        const sid = await api.connectVnc({
          hostId,
          tunnelSessionKey,
          host,
          port,
          username: creds?.username?.trim() || undefined,
          password: creds?.password || undefined,
          onFrame,
        });
        if (disposedRef.current) {
          void api.closeVnc(sid);
          return;
        }
        sessionRef.current = sid;
        retryCountRef.current = 0;
        setRetryInfo(null);
        setError(null);
        setBtnState("done");
        setPhase("connected");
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
          scheduleReconnect(msg);
        }
      }
    },
    [hostId, tunnelSessionKey, handleBinaryFrame, scheduleReconnect],
  );

  useEffect(() => {
    disposedRef.current = false;
    manualStopRef.current = false;

    const run = async () => {
      let host = targetHost;
      let port = targetPort;
      if (connectSeq > 0 && tunneled && onRestartTunnel) {
        try {
          const restarted = await onRestartTunnel();
          host = restarted.host;
          port = restarted.port;
          setLiveTarget({ host, port });
        } catch (err) {
          scheduleReconnect(err instanceof Error ? err.message : String(err));
          return;
        }
      }
      await connectSession(host, port, credsRef.current);
    };

    void run();

    return () => {
      disposedRef.current = true;
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      void api.setVncInputLock(false);
      if (sessionRef.current) {
        void api.closeVnc(sessionRef.current);
        sessionRef.current = null;
      }
    };
    // Reconnect on target change or explicit connectSeq bump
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
    if (domButtons & 1) mask |= 1;
    if (domButtons & 4) mask |= 2;
    if (domButtons & 2) mask |= 4;
    return mask;
  };

  const sendPointerEvent = (clientX: number, clientY: number, domButtons: number) => {
    const sid = sessionRef.current;
    if (!sid || phase !== "connected" || viewOnly) return;
    const { x, y } = toCanvasCoords(clientX, clientY);
    buttonsRef.current = mapMouseButtons(domButtons);
    void api.vncPointer(sid, x, y, buttonsRef.current).catch(() => {});
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const sid = sessionRef.current;
    if (!sid || phase !== "connected" || viewOnly) return;
    e.preventDefault();
    const { x, y } = toCanvasCoords(e.clientX, e.clientY);
    const wheelBit = e.deltaY < 0 ? 8 : 16;
    const base = buttonsRef.current;
    void api.vncPointer(sid, x, y, base | wheelBit).catch(() => {});
    void api.vncPointer(sid, x, y, base).catch(() => {});
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    // Hotkey Ctrl+Alt+G toggles Input Lock inside the focused VNC viewport
    if (e.ctrlKey && e.altKey && (e.key === "g" || e.key === "G")) {
      e.preventDefault();
      e.stopPropagation();
      void applyInputLock(!inputLocked);
      return;
    }
    const sid = sessionRef.current;
    if (!sid || phase !== "connected" || viewOnly) return;
    const keysym = keyEventToX11Keysym(e);
    if (keysym !== null) {
      e.preventDefault();
      void api.vncKey(sid, keysym, true).catch(() => {});
    }
  };

  const handleKeyUp = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const sid = sessionRef.current;
    if (!sid || phase !== "connected" || viewOnly) return;
    const keysym = keyEventToX11Keysym(e);
    if (keysym !== null) {
      e.preventDefault();
      void api.vncKey(sid, keysym, false).catch(() => {});
    }
  };

  const sendKeyChord = async (keysyms: number[]) => {
    const sid = sessionRef.current;
    if (!sid || phase !== "connected" || viewOnly) return;
    for (const k of keysyms) {
      await api.vncKey(sid, k, true);
    }
    for (let i = keysyms.length - 1; i >= 0; i--) {
      await api.vncKey(sid, keysyms[i], false);
    }
    setKeysMenuOpen(false);
    canvasRef.current?.focus();
  };

  const pasteClipboard = async () => {
    const sid = sessionRef.current;
    if (!sid || phase !== "connected" || viewOnly) return;
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        await api.vncClipboard(sid, text);
      }
    } catch {
      // Ignore if clipboard read isn't permitted
    }
  };

  const saveScreenshot = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `vnc-${displayHostname.replace(/[^a-z0-9._-]/gi, "_")}-${Date.now()}.png`;
      a.click();
      URL.revokeObjectURL(url);
    }, "image/png");
  };

  const toggleFullscreen = async () => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
    } else {
      await el.requestFullscreen().catch(() => {});
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    credsRef.current = {
      username: username.trim() || undefined,
      password: password || undefined,
    };
    if (hostId && savePassword && password) {
      await api.saveHostPassword(hostId, password).catch(() => {});
      onPasswordSaved?.();
    }
    retryCountRef.current = 0;
    setConnectSeq((c) => c + 1);
  };

  const triggerManualReconnect = () => {
    if (retryTimerRef.current) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    manualStopRef.current = false;
    retryCountRef.current = 0;
    setRetryInfo(null);
    setConnectSeq((c) => c + 1);
  };

  const endpointLabel = displayPort
    ? `${displayHostname}:${displayPort}`
    : displayHostname;

  return (
    <div ref={rootRef} className="flex h-full flex-col bg-[#0d1117] text-slate-100">
      {/* Versatile VNC Toolbar */}
      <div className="relative z-20 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#121721] px-3 py-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <ProtocolIcon protocol="vnc" className="h-4 w-4" />
          <span className="font-semibold text-slate-200">{endpointLabel}</span>
          {tunneled && (
            <span
              title={`Self-pointed Cloudflare tunnel proxied locally at ${liveTarget.host}:${liveTarget.port}`}
              className="inline-flex items-center gap-1 rounded-full bg-orange-500/15 px-2 py-0.5 text-[11px] font-medium text-orange-300"
            >
              <CloudflareIcon className="h-3 w-3" />
              CF → {liveTarget.host}:{liveTarget.port}
            </span>
          )}
          <span
            title="Active GPU renderer used for VNC texture upload & compositing"
            className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-300"
          >
            <Cpu className="h-3 w-3" />
            {gpuLabel}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              phase === "connected"
                ? "bg-emerald-500/15 text-emerald-300"
                : phase === "connecting" || phase === "reconnecting"
                  ? "bg-amber-500/15 text-amber-300"
                  : "bg-rose-500/15 text-rose-300"
            }`}
          >
            {phase === "connected"
              ? `${resolution.w}×${resolution.h} · ${fps} FPS`
              : phase === "reconnecting"
                ? `Reconnecting #${retryInfo?.attempt ?? 1}…`
                : phase === "connecting"
                  ? "Connecting…"
                  : phase === "auth"
                    ? "Auth Required"
                    : "Disconnected"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {phase === "connected" && (
            <>
              {/* Lock Windows Keys / Input Grab Toggle */}
              <button
                type="button"
                onClick={() => void applyInputLock(!inputLocked)}
                title={
                  inputLocked
                    ? "Release Input Lock (Ctrl+Alt+Home)"
                    : "Lock keyboard & Windows system keys (Win, Alt+Tab, Alt+F4) to VNC (Hotkey: Ctrl+Alt+G)"
                }
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition ${
                  inputLocked
                    ? "border-amber-500/60 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                    : "border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700"
                }`}
              >
                {inputLocked ? (
                  <>
                    <LockOpen className="h-3.5 w-3.5" />
                    Release Lock
                  </>
                ) : (
                  <>
                    <Lock className="h-3.5 w-3.5" />
                    Lock Input
                  </>
                )}
              </button>

              {/* View-only safety toggle */}
              <button
                type="button"
                onClick={() => setViewOnly((v) => !v)}
                title={viewOnly ? "Switch to Interactive Control" : "Enable View-Only Mode"}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                  viewOnly
                    ? "border-purple-500/50 bg-purple-500/20 text-purple-200"
                    : "border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700"
                }`}
              >
                {viewOnly ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                {viewOnly ? "View Only" : "Control"}
              </button>

              {/* Scaling cycle */}
              <button
                type="button"
                onClick={() =>
                  setFitMode((m) =>
                    m === "fit" ? "fill" : m === "fill" ? "native" : "fit",
                  )
                }
                title="Cycle Viewport Scale: Fit / Fill / 1:1"
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
              >
                {fitMode === "native" ? (
                  <Minimize2 className="h-3.5 w-3.5" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" />
                )}
                {fitMode === "fit" ? "Fit" : fitMode === "fill" ? "Fill" : "1:1"}
              </button>

              {/* Special Key Chords Menu */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setKeysMenuOpen((v) => !v)}
                  title="Send System Key Combination"
                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
                >
                  <Keyboard className="h-3.5 w-3.5" />
                  Keys
                  <ChevronDown className="h-3 w-3" />
                </button>
                <OriginMenu
                  open={keysMenuOpen}
                  onClose={() => setKeysMenuOpen(false)}
                  align="right"
                  origin="top right"
                  className="w-[190px]"
                >
                  <button
                    type="button"
                    onClick={() => void sendKeyChord([0xffe3, 0xffe9, 0xffff])}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-[var(--t-text)] hover:bg-[var(--t-hover)]"
                  >
                    <span>Ctrl + Alt + Del</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void sendKeyChord([0xffeb])}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-[var(--t-text)] hover:bg-[var(--t-hover)]"
                  >
                    <span>Win / Super</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void sendKeyChord([0xffe9, 0xff09])}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-[var(--t-text)] hover:bg-[var(--t-hover)]"
                  >
                    <span>Alt + Tab</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void sendKeyChord([0xffe3, 0xffe1, 0xff1b])}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-[var(--t-text)] hover:bg-[var(--t-hover)]"
                  >
                    <span>Ctrl + Shift + Esc</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void sendKeyChord([0xffe9, 0xffc1])}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-[var(--t-text)] hover:bg-[var(--t-hover)]"
                  >
                    <span>Alt + F4</span>
                  </button>
                </OriginMenu>
              </div>

              <button
                type="button"
                onClick={() => void pasteClipboard()}
                title="Send Local Clipboard to Remote"
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                Paste
              </button>

              <button
                type="button"
                onClick={saveScreenshot}
                title="Save Screenshot PNG"
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
              >
                <Camera className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={() => {
                  if (sessionRef.current) {
                    void api.vncRefresh(sessionRef.current);
                  }
                }}
                title="Full Framebuffer Refresh"
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                title="Toggle Fullscreen"
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
              >
                <Maximize className="h-3.5 w-3.5" />
              </button>
            </>
          )}

          {/* VNC General Settings Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setSettingsOpen((v) => !v)}
              title="VNC Options (Auto-Reconnect, Pointer Lock, Grab Hotkeys)"
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
            >
              <Settings2 className="h-3.5 w-3.5" />
            </button>
            <OriginMenu
              open={settingsOpen}
              onClose={() => setSettingsOpen(false)}
              align="right"
              origin="top right"
              className="w-[250px] p-3"
            >
              <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-[var(--t-text)]">
                <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--t-accent)]" />
                <span>VNC Session Options</span>
              </div>
              <label className="flex cursor-pointer items-center justify-between gap-2 py-1.5 text-xs text-[var(--t-text-secondary)]">
                <span>Mosh Auto-Reconnect</span>
                <input
                  type="checkbox"
                  checked={autoReconnect}
                  onChange={(e) => setAutoReconnect(e.target.checked)}
                  className="accent-[var(--t-accent)]"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2 py-1.5 text-xs text-[var(--t-text-secondary)]">
                <span>Capture Cursor on Lock</span>
                <input
                  type="checkbox"
                  checked={capturePointer}
                  onChange={(e) => setCapturePointer(e.target.checked)}
                  className="accent-[var(--t-accent)]"
                />
              </label>
              <div className="mt-2 border-t border-[var(--t-border)] pt-2 text-[11px] text-[var(--t-text-muted)]">
                Engage lock: <span className="font-mono font-semibold">Ctrl+Alt+G</span>
                <br />
                Release lock: <span className="font-mono font-semibold">Ctrl+Alt+Home</span>
              </div>
            </OriginMenu>
          </div>

          <button
            type="button"
            onClick={triggerManualReconnect}
            title="Reconnect VNC"
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
          >
            <RotateCw className="h-3.5 w-3.5" />
            Reconnect
          </button>
        </div>
      </div>

      {/* Main GPU-accelerated VNC Canvas / Overlay Viewport */}
      <div
        className={`relative flex-1 ${
          fitMode === "native"
            ? "overflow-auto p-3"
            : "flex items-center justify-center overflow-hidden p-1.5"
        }`}
      >
        {/* Floating Release Input Lock Banner when keyboard grab is engaged */}
        {inputLocked && phase === "connected" && (
          <div className="pointer-events-auto absolute top-3 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-amber-500/50 bg-[#181f2e]/95 px-3.5 py-1.5 text-xs text-amber-100 shadow-xl backdrop-blur-xs">
            <Lock className="h-3.5 w-3.5 text-amber-400" />
            <span className="font-medium">
              Input locked to VNC (Win, Alt+Tab, Alt+F4 isolated)
            </span>
            <button
              type="button"
              onClick={() => void applyInputLock(false)}
              className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2.5 py-0.5 text-[11px] font-bold text-slate-950 hover:bg-amber-400"
            >
              <Unlock className="h-3 w-3" />
              Release (Ctrl+Alt+Home)
            </button>
          </div>
        )}

        <canvas
          ref={canvasRef}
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
              : fitMode === "fill"
                ? "h-full w-full object-fill"
                : "block"
          }`}
        />

        {(phase === "connecting" || phase === "reconnecting") && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/70 backdrop-blur-xs">
            <div className="rounded-xl border border-slate-700 bg-[#151b26] px-6 py-4 text-center shadow-xl">
              <div className="mx-auto mb-2 h-6 w-6 animate-spin rounded-full border-2 border-sky-400 border-t-transparent" />
              <div className="flex items-center justify-center gap-1.5 text-sm font-semibold text-slate-100">
                {phase === "reconnecting" && <Wifi className="h-4 w-4 text-amber-400" />}
                <span>
                  {phase === "reconnecting"
                    ? `Network hiccup — reconnecting (#${retryInfo?.attempt ?? 1} in ${retryInfo?.delaySec ?? 2}s)…`
                    : "Connecting to VNC…"}
                </span>
              </div>
              <div className="mt-1 font-mono text-xs text-slate-400">
                {tunneled
                  ? `${displayHostname} via local tunnel ${liveTarget.host}:${liveTarget.port}`
                  : `${liveTarget.host}:${liveTarget.port}`}
              </div>
              {phase === "reconnecting" && (
                <button
                  type="button"
                  onClick={triggerManualReconnect}
                  className="mt-3 rounded-md bg-sky-600 px-3 py-1 text-xs font-semibold text-white hover:bg-sky-500"
                >
                  Retry Now
                </button>
              )}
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
                  <p className="text-xs text-slate-400">
                    {tunneled
                      ? `${displayHostname} (${liveTarget.host}:${liveTarget.port})`
                      : endpointLabel}
                  </p>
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
              <p className="mt-1.5 whitespace-pre-wrap text-xs text-rose-300">
                {error || "The remote VNC server ended the session."}
              </p>
              <button
                type="button"
                onClick={triggerManualReconnect}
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
