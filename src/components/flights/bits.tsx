import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink } from "react-router";
import { clsx } from "clsx";
import { Plane, PlugZap } from "lucide-react";
import { Badge, Button, EmptyState } from "@/components/common/ui";
import { useAuth } from "@/contexts/AuthContext";
import { useAsync } from "@/hooks/useAsync";
import { getFlightConfig } from "@/services/flights";
import type { FlightConfig, FlightState, Freshness, OfferCarrier } from "@shared/flights";
import { mark, say, tr, useLang } from "@/i18n";
import { FLIGHT_NAV } from "./nav";

export function FlightsNav() {
  useLang();
  return (
    <nav aria-label={tr("Flights")} className="border-b border-line bg-white no-print">
      <div className="container-page flex gap-1 overflow-x-auto py-2 [scrollbar-width:none]">
        {FLIGHT_NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => clsx("flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium", isActive ? "bg-navy-900 text-white" : "text-muted hover:bg-canvas hover:text-ink")}>
            <n.icon className="size-4" aria-hidden />
            {say(n.label)}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}

export function useFlightConfig() {
  const { role, initializing } = useAuth();
  return useAsync(() => (initializing ? Promise.resolve(null) : getFlightConfig(role ?? "")), [role, initializing]);
}

/** Shown wherever a supplier's data would be: never a stand-in for it. Staff also see how to set it up. */
export function NotConfigured({ config, feature, title, children }: { config: FlightConfig; feature: "booking" | "tracking"; title: string; children?: ReactNode }) {
  const steps = config.setup.filter((s) => (feature === "tracking" ? s.feature.startsWith("Live") : !s.feature.startsWith("Live")));
  return (
    <div className="space-y-4">
      <EmptyState icon={<PlugZap className="size-6" />} title={title}>{children}</EmptyState>
      {steps.length > 0 && (
        <section className="card p-5" aria-label="Setup steps">
          <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-semibold">Setup steps (shown to staff only)</h3><Link to="/admin/aviation?tab=surya"><Button size="sm">Add Surya flights</Button></Link></div>
          {steps.map((s) => (
            <div key={s.feature} className="mt-3 text-sm">
              <p className="font-medium">{s.feature}</p>
              <ol className="ml-5 mt-1 list-decimal space-y-1 text-muted">{s.steps.map((x) => <li key={x} className="break-words">{x}</li>)}</ol>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

export function AirlineLogo({ carrier, size = "size-9" }: { carrier: OfferCarrier; size?: string }) {
  const [broken, setBroken] = useState(false);
  if (carrier.logo && !broken) return <img src={carrier.logo} alt="" className={clsx(size, "rounded-md object-contain")} onError={() => setBroken(true)} loading="lazy" />;
  return <span className={clsx(size, "grid shrink-0 place-items-center rounded-md bg-navy-50 text-xs font-bold text-navy-900")} aria-hidden>{carrier.iata ?? <Plane className="size-4" />}</span>;
}

const STATE: Record<FlightState, { label: string; tone: "neutral" | "blue" | "green" | "amber" | "red" }> = {
  SCHEDULED: { label: mark("Scheduled"), tone: "neutral" },
  DEPARTED: { label: mark("Left the gate"), tone: "blue" },
  EN_ROUTE: { label: mark("In the air"), tone: "blue" },
  LANDED: { label: mark("Landed"), tone: "green" },
  ARRIVED: { label: mark("Arrived"), tone: "green" },
  CANCELLED: { label: mark("Cancelled"), tone: "red" },
  DIVERTED: { label: mark("Diverted"), tone: "red" },
  UNKNOWN: { label: mark("Status not known"), tone: "neutral" },
};
export function FlightStateBadge({ state }: { state: FlightState }) {
  return <Badge tone={STATE[state].tone}>{say(STATE[state].label)}</Badge>;
}
const FRESH: Record<Freshness, { label: string; tone: "green" | "amber" | "neutral" }> = {
  LIVE: { label: mark("Live position"), tone: "green" },
  RECENT: { label: mark("Recent position, not live"), tone: "amber" },
  OLD: { label: mark("Old position, not live"), tone: "neutral" },
  ESTIMATED: { label: mark("Estimated position, not live"), tone: "amber" },
};
export function FreshnessBadge({ value }: { value: Freshness }) {
  return <Badge tone={FRESH[value].tone}>{say(FRESH[value].label)}</Badge>;
}

/** The time by the server's clock, moving on every few seconds: a wrong clock on a phone must not make old data look live. */
export function useServerNow(serverNow: number | undefined, everyMs = 5_000): number {
  const [state, set] = useState({ from: 0, at: 0, now: serverNow ?? Date.now() });
  useEffect(() => {
    const at = performance.now();
    const base = serverNow ?? Date.now();
    const tick = () => set({ from: base, at, now: base + performance.now() - at });
    tick();
    const t = window.setInterval(tick, everyMs);
    return () => window.clearInterval(t);
  }, [serverNow, everyMs]);
  return state.now;
}
export function agoText(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  return s < 60 ? tr("{0} seconds ago", s) : s < 3600 ? tr("{0} min ago", Math.floor(s / 60)) : tr("{0} hr ago", Math.floor(s / 3600));
}
export function SourceLine({ source, fetchedAt, stale, now }: { source: string; fetchedAt: number; stale: boolean; now: number }) {
  return (
    <p className={clsx("text-xs", stale ? "font-semibold text-amber-800" : "text-muted")} role="status">
      {tr("Source: {0}. Updated {1}.", source, agoText(fetchedAt, now))}
      {stale && ` ${tr("The source is not answering, so this may be out of date.")}`}
    </p>
  );
}
/** A clock time at an airport, in that airport's own time zone. */
export function airportTime(at: number | null | undefined, zone: string | null | undefined, withDate = false): string {
  if (!at) return "—";
  return new Intl.DateTimeFormat("en-GB", { timeZone: zone ?? "UTC", hour: "2-digit", minute: "2-digit", ...(withDate ? { day: "2-digit", month: "short" } : {}) }).format(at) + (zone ? "" : " UTC");
}
