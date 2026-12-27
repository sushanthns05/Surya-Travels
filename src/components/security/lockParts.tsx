import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import { tr } from "@/i18n";

/**
 * PIN boxes: one per digit, a dot pops into each as it is typed and the next box glows. A real input lies over them,
 * so the phone's number keyboard, paste and screen readers all work. `shake` (a counter) shakes them once per change.
 */
export function PinSlots({ id, label, value, slots, optionalFrom, shake = 0, disabled, autoFocus, onChange, onComplete }: {
  id?: string; label: string; value: string; slots: number; optionalFrom?: number; shake?: number; disabled?: boolean; autoFocus?: boolean;
  onChange: (v: string) => void; onComplete?: (v: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (autoFocus && !disabled) input.current?.focus(); }, [autoFocus, disabled]);
  return (
    <div className="relative mx-auto w-fit">
      <div key={shake} className={clsx("flex gap-2 sm:gap-2.5", shake > 0 && "lock-shake")} aria-hidden>
        {Array.from({ length: slots }, (_, i) => {
          const filled = i < value.length;
          const next = focused && !disabled && i === Math.min(value.length, slots - 1) && !filled;
          return (
            <span key={i} className={clsx(
              "grid size-11 place-items-center rounded-xl border-2 transition-[border-color,background-color,transform] duration-200 sm:size-12",
              filled ? "scale-100 border-sun-500 bg-sun-50" : next ? "slot-caret border-sun-400 bg-white" : "border-line bg-white",
              optionalFrom !== undefined && i >= optionalFrom && !filled && "border-dashed",
              disabled && "opacity-50",
            )}>
              {filled && <span className="dot-pop size-3 rounded-full bg-navy-900" />}
            </span>
          );
        })}
      </div>
      <input
        ref={input} id={id} aria-label={label} type="password" inputMode="numeric" autoComplete="off" maxLength={slots} value={value} disabled={disabled}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onChange={(e) => {
          const v = e.target.value.replace(/\D/g, "").slice(0, slots);
          onChange(v);
          if (v.length === slots) onComplete?.(v);
        }}
        className="absolute inset-0 size-full cursor-pointer text-base opacity-0"
      />
    </div>
  );
}

const RIDGES = [
  "M10 13.5a20 20 0 0 1 28 0",
  "M8.5 23a16 16 0 0 1 31 0",
  "M11 27a13 13 0 0 1 26 0c0 4-1 7.5-2.5 10.5",
  "M15 28a9 9 0 0 1 18 0c0 3-.6 5.6-1.6 8",
  "M19 28a5 5 0 0 1 10 0v2.5",
  "M24 27.5v3.5c0 3-1 5.6-2.8 7.6",
  "M15.2 32.5c.6 2.2 1.6 4.2 3 5.8",
  "M11.6 33c.9 2 2 3.8 3.4 5.3",
  "M28.2 35c-.5 1.6-1.2 3-2.1 4.3",
];
export type FingerprintState = "idle" | "scanning" | "success" | "error";

/** A drawn fingerprint: its ridges draw in, rings ripple out, and a light sweeps over it while the device reads the finger. */
export function FingerprintArt({ state = "idle", size = 96 }: { state?: FingerprintState; size?: number }) {
  const id = "fp-" + useId().replace(/[^\w-]/g, "");
  const live = state === "idle" || state === "scanning";
  return (
    <span key={state === "error" ? "error" : "art"} className={clsx("relative inline-grid shrink-0 place-items-center", state === "scanning" && "fp-scanning", state === "error" && "lock-shake")} style={{ width: size, height: size }} aria-hidden>
      {live && (
        <>
          <span className="fp-ring absolute inset-0 rounded-full border-2 border-sun-400/70" />
          <span className="fp-ring absolute inset-0 rounded-full border-2 border-dawn-500/50" style={{ animationDelay: state === "scanning" ? "0.55s" : "1.1s" }} />
        </>
      )}
      <span className={clsx("absolute inset-0 rounded-full shadow-[inset_0_0_0_1px_rgba(12,26,46,0.06)] transition-colors duration-300",
        state === "success" ? "bg-green-50" : state === "error" ? "bg-red-50" : "bg-linear-to-br from-sun-50 via-white to-sun-100")} />
      <svg viewBox="6 6 36 36" width={size * 0.66} height={size * 0.66} fill="none" strokeWidth={2} strokeLinecap="round" className="relative">
        <defs>
          <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#fbbf24" stopOpacity="0" />
            <stop offset="0.5" stopColor="#f59e0b" />
            <stop offset="1" stopColor="#f97316" stopOpacity="0" />
          </linearGradient>
          <clipPath id={`${id}-c`}><circle cx="24" cy="26" r="21" /></clipPath>
        </defs>
        <g className={clsx("transition-[stroke] duration-300", state === "success" ? "stroke-green-600" : state === "error" ? "stroke-red-600" : "stroke-navy-900")}>
          {RIDGES.map((d, i) => <path key={i} d={d} className="fp-ridge" style={{ animationDelay: `${i * 70}ms` }} />)}
        </g>
        {state === "scanning" && (
          <g clipPath={`url(#${id}-c)`}>
            <rect className="fp-sweep" x="2" y="19" width="44" height="10" fill={`url(#${id}-g)`} opacity="0.25" />
            <rect className="fp-sweep" x="2" y="23" width="44" height="2.4" rx="1.2" fill={`url(#${id}-g)`} />
          </g>
        )}
      </svg>
      {state === "success" && (
        <span className="badge-pop absolute -right-0.5 -bottom-0.5 grid size-[34%] max-h-9 max-w-9 min-h-6 min-w-6 place-items-center rounded-full bg-green-600 text-white shadow-md">
          <svg viewBox="0 0 24 24" className="size-[60%]" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round"><path className="check-draw" d="M5 12.5l4.5 4.5L19 7.5" /></svg>
        </span>
      )}
    </span>
  );
}

/** A green circle whose tick draws itself. */
export function SuccessCheck({ size = 72 }: { size?: number }) {
  return (
    <span className="relative mx-auto grid place-items-center" style={{ width: size, height: size }} aria-hidden>
      <span className="fp-ring absolute inset-0 rounded-full border-2 border-green-500/50" style={{ animationIterationCount: 2 }} />
      <span className="badge-pop grid size-full place-items-center rounded-full bg-linear-to-br from-green-500 to-green-700 text-white shadow-[0_10px_24px_-10px_rgba(22,163,74,0.8)]">
        <svg viewBox="0 0 24 24" className="size-1/2" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round"><path className="check-draw" d="M5 12.5l4.5 4.5L19 7.5" /></svg>
      </span>
    </span>
  );
}

/** A padlock whose shackle lifts and swings open. */
export function LockIcon({ open, className }: { open?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M7.5 11V7.5a4.5 4.5 0 0 1 9 0V11" className={open ? "shackle-open" : undefined} />
      <rect x="4.5" y="11" width="15" height="10" rx="2.5" />
      <circle cx="12" cy="15.5" r="1.3" fill="currentColor" />
      <path d="M12 16.8v1.4" />
    </svg>
  );
}

/** How hard a password is to guess, as four bars. */
export function StrengthMeter({ value }: { value: string }) {
  const score = !value ? 0 : [value.length >= 8, /[A-Za-z]/.test(value) && /\d/.test(value), value.length >= 12, /[^A-Za-z0-9]/.test(value)].filter(Boolean).length;
  const label = [tr("Too short"), tr("Weak"), tr("Fair"), tr("Good"), tr("Strong")][score]!;
  const color = ["bg-line", "bg-red-500", "bg-sun-500", "bg-green-500", "bg-green-600"][score]!;
  return (
    <div className="space-y-1" aria-live="polite">
      <div className="flex gap-1" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className="h-1.5 flex-1 overflow-hidden rounded-full bg-line">
            <span className={clsx("block h-full rounded-full transition-all duration-300", i < score ? `${color} w-full` : "w-0")} />
          </span>
        ))}
      </div>
      {value && <p className="text-xs text-muted">{tr("Strength: {0}", label)}</p>}
    </div>
  );
}

/** A key of the on-screen number pad. */
export function PadKey({ children, onClick, label, accent, disabled }: { children: ReactNode; onClick: () => void; label?: string; accent?: boolean; disabled?: boolean }) {
  return (
    <button type="button" tabIndex={-1} aria-label={label} onClick={onClick} disabled={disabled}
      className={clsx("h-12 rounded-xl text-lg font-semibold transition-[transform,background-color] duration-150 active:scale-90 disabled:opacity-50 motion-reduce:active:scale-100",
        accent ? "bg-linear-to-br from-sun-400 to-dawn-500 text-navy-950 shadow-[0_6px_14px_-8px_rgba(249,115,22,0.9)]" : "bg-canvas text-navy-900 hover:bg-sun-50")}>
      {children}
    </button>
  );
}
