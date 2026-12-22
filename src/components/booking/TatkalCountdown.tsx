import { useEffect, useState } from "react";
import { clsx } from "clsx";
import { Timer } from "lucide-react";
import { TATKAL_STATUS_TEXT, type TatkalStatus } from "@shared";
import { dateLocale, say, tr, useLang } from "@/i18n";

const ist = (epoch: number) =>
  new Intl.DateTimeFormat(dateLocale(), { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(epoch);

export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function formatLeft(ms: number): string {
  if (ms <= 0) return "0s";
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d) return `${d}d ${h}h ${m}m`;
  if (h) return `${h}h ${m}m ${sec.toString().padStart(2, "0")}s`;
  return `${m}m ${sec.toString().padStart(2, "0")}s`;
}

const STATUS_COLOR: Record<TatkalStatus, string> = {
  NOT_OPEN: "bg-royal-50 text-royal-800 border-royal-200",
  AVAILABLE: "bg-green-50 text-green-800 border-green-200",
  LIMITED_AVAILABILITY: "bg-amber-50 text-amber-800 border-amber-200",
  WAITLIST: "bg-amber-50 text-amber-800 border-amber-200",
  SOLD_OUT: "bg-red-50 text-red-800 border-red-200",
  CLOSED: "bg-slate-50 text-slate-700 border-slate-200",
};

/**
 * Tatkal status with a live countdown to opening (or closing). Times shown in IST; the server decides whether
 * booking is open, so a page whose clock is off can never book early.
 */
export function TatkalPanel(props: {
  status: TatkalStatus;
  opensAtEpoch: number;
  closesAtEpoch?: number;
  free?: number;
  total?: number;
  chargePaise: number;
  maxPassengers?: number;
  unit?: "berth" | "seat";
  onOpen?: () => void;
  className?: string;
}) {
  useLang();
  const now = useNow();
  const { status, opensAtEpoch, closesAtEpoch } = props;
  const waiting = status === "NOT_OPEN" && now < opensAtEpoch;
  const opened = status === "NOT_OPEN" && now >= opensAtEpoch;
  useEffect(() => {
    if (opened) props.onOpen?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);
  const unit = props.unit ?? "berth";
  return (
    <div className={clsx("rounded-xl border p-3 text-sm", STATUS_COLOR[status], props.className)} role="status" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">{tr("Tatkal · {0}", opened ? tr("Opening…") : say(TATKAL_STATUS_TEXT[status]))}</span>
        {props.total !== undefined && (
          <span className="text-xs">
            {unit === "berth" ? tr("{0} of {1} Tatkal berths free", props.free ?? 0, props.total) : tr("{0} of {1} Tatkal seats free", props.free ?? 0, props.total)}
          </span>
        )}
      </div>
      {waiting && (
        <p className="mt-1 flex items-center gap-1.5 font-mono text-base font-bold" aria-label={tr("Tatkal opens in {0}", formatLeft(opensAtEpoch - now))}>
          <Timer className="size-4" />{" "}{tr("Opens in {0}", formatLeft(opensAtEpoch - now))}
        </p>
      )}
      <p className="mt-1 text-xs">
        {waiting ? tr("Opens {0} IST", ist(opensAtEpoch)) : closesAtEpoch && status !== "CLOSED" ? tr("Closes {0} IST ({1} left)", ist(closesAtEpoch), formatLeft(closesAtEpoch - now)) : status === "CLOSED" ? unit === "berth" ? tr("Tatkal has closed; any unsold Tatkal berths are now in General.") : tr("Tatkal has closed; any unsold Tatkal seats are now in General.") : ""}
        {unit === "berth" ? tr(" · ₹{0} Tatkal charge per passenger", (props.chargePaise / 100).toFixed(0)) : tr(" · ₹{0} Tatkal charge per seat", (props.chargePaise / 100).toFixed(0))}
        {props.maxPassengers ? unit === "berth" ? tr(" · up to {0} passengers", props.maxPassengers) : tr(" · up to {0} seats", props.maxPassengers) : ""}
      </p>
    </div>
  );
}
