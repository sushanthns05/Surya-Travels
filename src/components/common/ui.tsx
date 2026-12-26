import { clsx } from "clsx";
import { Children, forwardRef, useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode, type InputHTMLAttributes, type SelectHTMLAttributes } from "react";
import { AlertTriangle, CheckCircle2, Info, Loader2, X, XCircle, FlaskConical } from "lucide-react";
import { formatINR } from "@shared";
import { say, tr } from "@/i18n";

// ───────────── Button ─────────────
type Variant = "primary" | "secondary" | "accent" | "ghost" | "danger" | "outline";
const variants: Record<Variant, string> = {
  primary: "bg-royal-600 text-white hover:bg-royal-700 disabled:bg-royal-600/50",
  secondary: "bg-navy-900 text-white hover:bg-navy-800 disabled:bg-navy-900/50",
  accent: "bg-sun-500 text-navy-950 hover:bg-sun-400 disabled:bg-sun-500/50",
  outline: "border border-line bg-white text-ink hover:bg-canvas disabled:text-muted",
  ghost: "text-ink hover:bg-canvas disabled:text-muted",
  danger: "bg-red-600 text-white hover:bg-red-700 disabled:bg-red-600/50",
};
const sizes = { sm: "h-9 px-3 text-sm", md: "h-11 px-4 text-sm", lg: "h-12 px-6 text-base" };

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: keyof typeof sizes;
  loading?: boolean;
  icon?: ReactNode;
  block?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading, icon, block, className, children, disabled, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={clsx(
        "inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors disabled:cursor-not-allowed",
        variants[variant],
        sizes[size],
        block && "w-full",
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});

// ───────────── Form fields ─────────────
export function Field({ label, error, hint, children, htmlFor, required }: { label: string; error?: string; hint?: string; children: ReactNode; htmlFor?: string; required?: boolean }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="label">
        {label}
        {required && <span className="text-red-600" aria-hidden> *</span>}
      </label>
      {children}
      {error ? (
        <p className="mt-1 text-xs text-red-600" role="alert">{say(error)}</p>
      ) : hint ? (
        <p className="mt-1 text-xs text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

export const TextInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; hint?: string }>(function TextInput(
  { label, error, hint, id, className, required, ...rest },
  ref,
) {
  const auto = useId();
  const inputId = id ?? auto;
  return (
    <Field label={label} error={error} hint={hint} htmlFor={inputId} required={required}>
      <input ref={ref} id={inputId} required={required} aria-invalid={!!error || undefined} className={clsx("input", error && "input-error", className)} {...rest} />
    </Field>
  );
});

export function SelectInput({ label, error, options, id, required, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; error?: string; options: { value: string; label: string }[] }) {
  const auto = useId();
  const inputId = id ?? auto;
  return (
    <Field label={label} error={error} htmlFor={inputId} required={required}>
      <select id={inputId} required={required} aria-invalid={!!error || undefined} className={clsx("input", error && "input-error")} {...rest}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </Field>
  );
}

// ───────────── Feedback ─────────────
export function Spinner({ label = "Loading", className }: { label?: string; className?: string }) {
  return (
    <div role="status" className={clsx("flex flex-col items-center justify-center gap-2 py-10 text-muted", className)}>
      <TrackTrain />
      <span className="text-sm">{say(label)}…</span>
    </div>
  );
}

/** A small Surya train running along a dotted track. It stands still for prefers-reduced-motion. */
function TrackTrain() {
  return (
    <span className="loader-track" aria-hidden>
      <svg className="loader-train" viewBox="0 0 40 16">
        <rect x="0" y="3" width="15" height="9" rx="2" fill="#142b4a" />
        <path d="M17 3 H31 Q36 3 38 8 L39 12 H17 Z" fill="#142b4a" />
        {[3, 8.5, 20, 26].map((x) => <rect key={x} x={x} y="5" width="3.5" height="3" rx="0.6" fill="#fbbf24" />)}
        <rect x="0" y="9.5" width="39" height="1.2" fill="#f97316" />
        {[4, 11, 21, 33].map((x) => <circle key={x} cx={x} cy="13.5" r="1.8" fill="#142b4a" />)}
      </svg>
    </span>
  );
}

const alertStyles = {
  info: { box: "border-royal-600/20 bg-royal-50 text-navy-900", Icon: Info },
  success: { box: "border-green-600/20 bg-green-50 text-green-900", Icon: CheckCircle2 },
  warning: { box: "border-sun-500/30 bg-sun-50 text-amber-900", Icon: AlertTriangle },
  error: { box: "border-red-600/20 bg-red-50 text-red-900", Icon: XCircle },
};

export function Alert({ kind = "info", title, children, className }: { kind?: keyof typeof alertStyles; title?: string; children?: ReactNode; className?: string }) {
  const { box, Icon } = alertStyles[kind];
  return (
    <div role={kind === "error" ? "alert" : "status"} className={clsx("flex gap-3 rounded-lg border p-3 text-sm", box, className)}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={clsx(title && "mt-0.5")}>{typeof children === "string" ? say(children) : Array.isArray(children) ? Children.map(children, (c: ReactNode) => (typeof c === "string" ? say(c) : c)) : children}</div>}
      </div>
    </div>
  );
}

/** `heading` is "h1" where this is the whole page. */
export function EmptyState({ icon, title, children, action, heading: Heading = "h3" }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode; heading?: "h1" | "h3" }) {
  return (
    <div className="card flex flex-col items-center px-6 py-12 text-center">
      {icon && <div className="mb-3 rounded-full bg-canvas p-3 text-muted">{icon}</div>}
      <Heading className="text-base font-semibold">{title}</Heading>
      {children && <div className="mt-1 max-w-md text-sm text-muted">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

// ───────────── Badges ─────────────
const badgeTones = {
  neutral: "bg-canvas text-ink ring-line",
  blue: "bg-royal-50 text-royal-700 ring-royal-600/20",
  green: "bg-green-50 text-green-700 ring-green-600/20",
  amber: "bg-sun-50 text-amber-800 ring-sun-500/30",
  red: "bg-red-50 text-red-700 ring-red-600/20",
  navy: "bg-navy-900 text-white ring-navy-900",
};
export function Badge({ tone = "neutral", children, className }: { tone?: keyof typeof badgeTones; children: ReactNode; className?: string }) {
  return <span className={clsx("inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold ring-1 ring-inset", badgeTones[tone], className)}>{children}</span>;
}

export function DemoBadge({ label = "DEMO" }: { label?: string }) {
  return (
    <Badge tone="amber" className="uppercase tracking-wide">
      <FlaskConical className="size-3" aria-hidden />
      {label}
    </Badge>
  );
}

const statusTone: Record<string, keyof typeof badgeTones> = {
  CONFIRMED: "green",
  PAID: "green",
  SUCCESSFUL: "green",
  AVAILABLE: "green",
  PENDING_PAYMENT: "amber",
  PENDING: "amber",
  PROCESSING: "blue",
  REFUND_PENDING: "amber",
  RAC: "amber",
  WAITLIST: "amber",
  REFUNDED: "blue",
  PARTIALLY_REFUNDED: "blue",
  CANCELLED: "neutral",
  EXPIRED: "neutral",
  FAILED: "red",
  NOT_AVAILABLE: "red",
  BOOKING_CLOSED: "neutral",
  OPEN: "amber",
  IN_PROGRESS: "blue",
  RESOLVED: "green",
  CLOSED: "neutral",
};
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <Badge tone={statusTone[status] ?? "neutral"}>{say(label ?? status.replace(/_/g, " "))}</Badge>;
}

export function Money({ paise, className }: { paise: number; className?: string }) {
  return <span className={clsx("tabular-nums", className)}>{formatINR(paise)}</span>;
}

// ───────────── Modal ─────────────
export function Modal({ open, onClose, title, children, footer, size = "md" }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; size?: "md" | "lg" | "xl" }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      prev?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-navy-950/50 p-0 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={clsx(
          "flex max-h-[92vh] w-full flex-col rounded-t-2xl bg-white shadow-xl outline-none sm:rounded-2xl",
          size === "md" ? "sm:max-w-lg" : size === "lg" ? "sm:max-w-2xl" : "sm:max-w-4xl",
        )}
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 className="text-base font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded-md p-1 text-muted hover:bg-canvas" aria-label={tr("Close dialog")}>
            <X className="size-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

// ───────────── Tabs ─────────────
export function Tabs<T extends string>({ tabs, value, onChange, className }: { tabs: { value: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; className?: string }) {
  return (
    <div role="tablist" className={clsx("flex gap-1 overflow-x-auto rounded-lg bg-canvas p-1", className)}>
      {tabs.map((t) => (
        <button type="button"
          key={t.value}
          role="tab"
          aria-selected={value === t.value}
          onClick={() => onChange(t.value)}
          className={clsx(
            "flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium transition-colors",
            value === t.value ? "bg-white text-navy-900 shadow-sm" : "text-muted hover:text-ink",
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-2xl font-bold sm:text-[1.7rem]">{title}</h1>
        {subtitle && <div className="mt-1 text-sm text-muted">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx("animate-pulse rounded-md bg-line/70", className)} aria-hidden />;
}
