import React, { useEffect, useRef, useState } from "react";
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useSpring,
} from "framer-motion";
import { Check, Loader2, Search, X } from "lucide-react";

const SPRING_SNAPPY = { type: "spring" as const, stiffness: 520, damping: 32, mass: 0.8 };
const SPRING_SOFT = { type: "spring" as const, stiffness: 360, damping: 28, mass: 0.9 };

/* -------------------------------------------------------------------------- */
/* 1. Toggle squash                                                           */
/* -------------------------------------------------------------------------- */
interface SquashToggleProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  size?: "sm" | "md";
  ariaLabel?: string;
}

export function SquashToggle({
  checked,
  onChange,
  disabled,
  size = "md",
  ariaLabel,
}: SquashToggleProps) {
  const [squashing, setSquashing] = useState(false);

  const trackCls = size === "sm" ? "h-5 w-9" : "h-6 w-11";
  const thumbSize = size === "sm" ? 14 : 18;
  const travel = size === "sm" ? 16 : 20;

  const handleClick = () => {
    if (disabled) return;
    setSquashing(true);
    onChange(!checked);
    window.setTimeout(() => setSquashing(false), 180);
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={handleClick}
      className={`relative inline-flex ${trackCls} shrink-0 cursor-pointer items-center rounded-full p-[3px] transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-50 ${
        checked ? "bg-[var(--t-accent)]" : "bg-[var(--t-control-bg)]"
      }`}
    >
      <motion.span
        className="block rounded-full bg-white shadow-sm"
        style={{ width: thumbSize, height: thumbSize, transformOrigin: "center" }}
        animate={{
          x: checked ? travel : 0,
          scaleX: squashing ? 1.38 : 1,
          scaleY: squashing ? 0.78 : 1,
        }}
        transition={SPRING_SNAPPY}
      />
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Hold to confirm                                                         */
/* -------------------------------------------------------------------------- */
interface HoldToConfirmButtonProps {
  onConfirm: () => void | Promise<void>;
  children: React.ReactNode;
  holdMs?: number;
  className?: string;
  title?: string;
}

export function HoldToConfirmButton({
  onConfirm,
  children,
  holdMs = 680,
  className = "",
  title = "Hold to delete",
}: HoldToConfirmButtonProps) {
  const [holding, setHolding] = useState(false);
  const [progress, setProgress] = useState(0);
  const [done, setDone] = useState(false);
  const rafRef = useRef<number | null>(null);
  const startRef = useRef<number>(0);

  const stop = (reset = true) => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    setHolding(false);
    if (reset) setProgress(0);
  };

  const start = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (done) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if pointer capture unavailable
    }
    setHolding(true);
    startRef.current = performance.now();
    const tick = (now: number) => {
      const pct = Math.min(1, (now - startRef.current) / holdMs);
      setProgress(pct);
      if (pct >= 1) {
        stop(false);
        setDone(true);
        void onConfirm();
        window.setTimeout(() => {
          setDone(false);
          setProgress(0);
        }, 400);
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  const release = (e: React.PointerEvent<HTMLButtonElement>) => {
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    stop(true);
  };

  useEffect(() => () => stop(false), []);

  return (
    <motion.button
      type="button"
      title={title}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={start}
      onPointerUp={release}
      onPointerCancel={release}
      animate={{ scale: holding ? 0.94 : done ? 1.06 : 1 }}
      transition={SPRING_SNAPPY}
      className={`relative overflow-hidden select-none ${className}`}
    >
      <motion.span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-0 bg-[#ef4444]/30"
        animate={{ width: `${progress * 100}%` }}
        transition={{ duration: 0.04, ease: "linear" }}
      />
      <span className="relative z-10 flex items-center justify-center gap-1">
        {done ? <Check className="h-3.5 w-3.5 text-[#ef4444]" /> : children}
      </span>
    </motion.button>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Magnetic button                                                         */
/* -------------------------------------------------------------------------- */
interface MagneticButtonProps {
  children: React.ReactNode;
  className?: string;
  strength?: number;
  disabled?: boolean;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  type?: "button" | "submit" | "reset";
  title?: string;
}

export function MagneticButton({
  children,
  className = "",
  strength = 0.28,
  disabled,
  onClick,
  type = "button",
  title,
}: MagneticButtonProps) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const x = useSpring(mx, { stiffness: 320, damping: 20, mass: 0.5 });
  const y = useSpring(my, { stiffness: 320, damping: 20, mass: 0.5 });

  const onMove = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (disabled || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const dx = e.clientX - (rect.left + rect.width / 2);
    const dy = e.clientY - (rect.top + rect.height / 2);
    mx.set(Math.max(-4, Math.min(4, dx * strength)));
    my.set(Math.max(-3, Math.min(3, dy * strength)));
  };

  const reset = () => {
    mx.set(0);
    my.set(0);
  };

  // Keep the <button> hit-target stationary so rapid clicks while moving the mouse
  // always land; animate only the inner span visually.
  return (
    <button
      ref={ref}
      type={type}
      title={title}
      disabled={disabled}
      onClick={onClick}
      onMouseMove={onMove}
      onMouseLeave={reset}
      className={className}
    >
      <motion.span
        style={{ x, y }}
        whileTap={disabled ? undefined : { scale: 0.97 }}
        className="inline-flex h-full w-full items-center justify-center gap-1.5"
      >
        {children}
      </motion.span>
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Tap pill glide                                                          */
/* -------------------------------------------------------------------------- */
export function TapPill({
  layoutId,
  className = "",
}: {
  layoutId: string;
  className?: string;
}) {
  return (
    <motion.span
      layoutId={layoutId}
      transition={{ type: "spring", stiffness: 460, damping: 34, mass: 0.75 }}
      className={`pointer-events-none absolute inset-0 ${className}`}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* 5. Skeleton handoff                                                        */
/* -------------------------------------------------------------------------- */
interface SkeletonHandoffProps {
  loading: boolean;
  skeleton: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export function SkeletonHandoff({
  loading,
  skeleton,
  children,
  className = "",
}: SkeletonHandoffProps) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      {loading ? (
        <motion.div
          key="skeleton"
          initial={{ opacity: 0.6 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16, ease: "easeOut" }}
          className={className}
        >
          {skeleton}
        </motion.div>
      ) : (
        <motion.div
          key="content"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className={className}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function CardSkeletonGrid({ count = 6 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="rounded-xl border border-[var(--t-border)] bg-[var(--t-surface)] p-4"
        >
          <div className="flex items-center justify-between">
            <div className="kb-shimmer h-5 w-12 rounded-md" />
            <div className="kb-shimmer h-5 w-5 rounded-full" />
          </div>
          <div className="kb-shimmer mt-4 h-4 w-2/3 rounded" />
          <div className="kb-shimmer mt-2 h-3 w-1/2 rounded" />
          <div className="kb-shimmer mt-5 h-8 w-full rounded-lg" />
        </div>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 6. Button to progress                                                      */
/* -------------------------------------------------------------------------- */
interface ProgressButtonProps {
  idleLabel: string;
  loadingLabel?: string;
  doneLabel?: string;
  status: "idle" | "loading" | "done";
  onClick?: () => void;
  type?: "button" | "submit";
  disabled?: boolean;
  className?: string;
}

export function ProgressButton({
  idleLabel,
  loadingLabel = "Working...",
  doneLabel = "Done",
  status,
  onClick,
  type = "button",
  disabled,
  className = "",
}: ProgressButtonProps) {
  return (
    <MagneticButton
      type={type}
      disabled={disabled || status === "loading"}
      onClick={onClick}
      className={`relative inline-flex items-center justify-center overflow-hidden ${className}`}
    >
      <AnimatePresence mode="wait" initial={false}>
        {status === "idle" && (
          <motion.span
            key="idle"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.14 }}
            className="inline-flex items-center gap-1.5"
          >
            {idleLabel}
          </motion.span>
        )}
        {status === "loading" && (
          <motion.span
            key="loading"
            initial={{ opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.85 }}
            transition={{ duration: 0.14 }}
            className="inline-flex items-center gap-2"
          >
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {loadingLabel}
          </motion.span>
        )}
        {status === "done" && (
          <motion.span
            key="done"
            initial={{ opacity: 0, scale: 0.7 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={SPRING_SNAPPY}
            className="inline-flex items-center gap-1.5"
          >
            <Check className="h-3.5 w-3.5" />
            {doneLabel}
          </motion.span>
        )}
      </AnimatePresence>
    </MagneticButton>
  );
}

/* -------------------------------------------------------------------------- */
/* 7. Origin aware menu                                                       */
/* -------------------------------------------------------------------------- */
interface OriginMenuProps {
  open: boolean;
  onClose: () => void;
  origin?: "top left" | "top right" | "bottom left" | "bottom right";
  align?: "left" | "right";
  side?: "bottom" | "top";
  className?: string;
  children: React.ReactNode;
}

export function OriginMenu({
  open,
  onClose,
  origin = "top left",
  align = "left",
  side = "bottom",
  className = "",
  children,
}: OriginMenuProps) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onDown = (e: MouseEvent) => {
      const container = ref.current?.parentElement;
      if (container && !container.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown, true);
    };
  }, [open, onClose]);

  const posCls = `${side === "bottom" ? "top-full mt-1.5" : "bottom-full mb-1.5"} ${
    align === "right" ? "right-0" : "left-0"
  }`;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={ref}
          initial={{ opacity: 0, scale: 0.94, y: side === "bottom" ? -3 : 3 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: side === "bottom" ? -2 : 2 }}
          transition={{ duration: 0.09, ease: "easeOut" }}
          style={{ transformOrigin: origin }}
          className={`absolute z-50 ${posCls} min-w-[188px] rounded-xl border border-[var(--t-border)] bg-[var(--t-surface)] p-1.5 shadow-xl shadow-black/20 ${className}`}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* -------------------------------------------------------------------------- */
/* 8. Search expand                                                           */
/* -------------------------------------------------------------------------- */
interface SearchExpandProps {
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
}

export function SearchExpand({
  value,
  onChange,
  placeholder = "Search...",
}: SearchExpandProps) {
  const [expanded, setExpanded] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const open = () => {
    setExpanded(true);
    window.setTimeout(() => inputRef.current?.focus(), 40);
  };

  const close = () => {
    onChange("");
    setExpanded(false);
  };

  const isOpen = expanded || value.length > 0;

  return (
    <motion.div
      animate={{ width: isOpen ? 210 : 32 }}
      transition={SPRING_SOFT}
      className={`relative flex h-8 items-center overflow-hidden rounded-lg border transition-colors ${
        isOpen
          ? "border-[var(--t-accent)] bg-[var(--t-input-bg)]"
          : "border-transparent bg-transparent hover:bg-[var(--t-hover)]"
      }`}
    >
      <button
        type="button"
        title="Search"
        onClick={open}
        className="flex h-8 w-8 shrink-0 items-center justify-center text-[var(--t-text-secondary)]"
      >
        <Search className="h-4 w-4" />
      </button>
      {isOpen && (
        <>
          <input
            ref={inputRef}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onBlur={() => {
              if (!value) setExpanded(false);
            }}
            placeholder={placeholder}
            className="min-w-0 flex-1 bg-transparent pr-1 text-xs text-[var(--t-text)] outline-none placeholder:text-[var(--t-text-muted)]"
          />
          {value && (
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                close();
              }}
              className="mr-1.5 rounded p-0.5 text-[var(--t-text-muted)] hover:bg-[var(--t-hover)] hover:text-[var(--t-text)]"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </>
      )}
    </motion.div>
  );
}

/* -------------------------------------------------------------------------- */
/* 9. Velocity tilt                                                           */
/* -------------------------------------------------------------------------- */
interface VelocityTiltCardProps {
  children: React.ReactNode;
  className?: string;
  onDoubleClick?: () => void;
  onClick?: () => void;
}

export function VelocityTiltCard({
  children,
  className = "",
  onDoubleClick,
  onClick,
}: VelocityTiltCardProps) {
  const lastRef = useRef<{ x: number; y: number; t: number } | null>(null);
  const rawRx = useMotionValue(0);
  const rawRy = useMotionValue(0);
  const rx = useSpring(rawRx, { stiffness: 260, damping: 20, mass: 0.55 });
  const ry = useSpring(rawRy, { stiffness: 260, damping: 20, mass: 0.55 });
  const timerRef = useRef<number | null>(null);

  const handleMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const now = performance.now();
    const prev = lastRef.current;
    lastRef.current = { x: e.clientX, y: e.clientY, t: now };
    if (!prev) return;
    const dt = Math.max(8, now - prev.t);
    const vx = (e.clientX - prev.x) / dt;
    const vy = (e.clientY - prev.y) / dt;
    rawRy.set(Math.max(-9, Math.min(9, vx * 10)));
    rawRx.set(Math.max(-7, Math.min(7, -vy * 9)));
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      rawRx.set(0);
      rawRy.set(0);
    }, 110);
  };

  const reset = () => {
    lastRef.current = null;
    rawRx.set(0);
    rawRy.set(0);
  };

  return (
    <div style={{ perspective: 900 }}>
      <motion.div
        onMouseMove={handleMove}
        onMouseLeave={reset}
        onDoubleClick={onDoubleClick}
        onClick={onClick}
        style={{
          rotateX: rx,
          rotateY: ry,
          transformStyle: "preserve-3d",
        }}
        className={className}
      >
        {children}
      </motion.div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 10. Liquid heart                                                           */
/* -------------------------------------------------------------------------- */
export function LiquidHeart({
  active,
  onToggle,
}: {
  active: boolean;
  onToggle: (e: React.MouseEvent) => void;
}) {
  const [burstKey, setBurstKey] = useState(0);

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!active) setBurstKey((k) => k + 1);
    onToggle(e);
  };

  const droplets = [0, 60, 120, 180, 240, 300];

  return (
    <button
      type="button"
      onClick={handleClick}
      title={active ? "Remove favorite" : "Favorite"}
      className="relative flex h-7 w-7 items-center justify-center rounded-full hover:bg-[var(--t-hover)]"
    >
      <AnimatePresence>
        {active && burstKey > 0 && (
          <React.Fragment key={burstKey}>
            <motion.span
              initial={{ scale: 0.2, opacity: 0.9 }}
              animate={{ scale: 1.9, opacity: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.45, ease: "easeOut" }}
              className="pointer-events-none absolute h-4 w-4 rounded-full border-2 border-[#f43f5e]"
            />
            {droplets.map((deg) => {
              const rad = (deg * Math.PI) / 180;
              return (
                <motion.span
                  key={deg}
                  initial={{ x: 0, y: 0, scale: 1, opacity: 1 }}
                  animate={{
                    x: Math.cos(rad) * 14,
                    y: Math.sin(rad) * 14,
                    scale: 0,
                    opacity: 0,
                  }}
                  transition={{ duration: 0.48, ease: [0.16, 1, 0.3, 1] }}
                  className="pointer-events-none absolute h-1.5 w-1.5 rounded-full bg-[#f43f5e]"
                />
              );
            })}
          </React.Fragment>
        )}
      </AnimatePresence>

      <motion.svg
        viewBox="0 0 24 24"
        className="h-4 w-4"
        animate={
          active
            ? { scale: [1, 1.38, 0.88, 1.08, 1], rotate: [0, -8, 6, 0] }
            : { scale: 1, rotate: 0 }
        }
        transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
      >
        <path
          d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"
          fill={active ? "#f43f5e" : "none"}
          stroke={active ? "#f43f5e" : "var(--t-text-muted)"}
          strokeWidth={active ? 1.4 : 1.8}
        />
      </motion.svg>
    </button>
  );
}
