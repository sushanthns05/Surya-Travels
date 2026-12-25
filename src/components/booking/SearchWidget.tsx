import { useCallback, useImperativeHandle, useRef, useState, type FormEvent, type Ref } from "react";
import { useNavigate } from "react-router";
import { ArrowLeftRight, Bus, CalendarDays, MapPin, Search, Train, Users } from "lucide-react";
import { clsx } from "clsx";
import { Autocomplete, type Option } from "./Autocomplete";
import { loadCustomStations } from "@/services/stations";
import { Button } from "@/components/common/ui";
import {
  addDays,
  getCity,
  getStation,
  searchCities,
  searchStations,
  todayIST,
  TRAIN_CLASSES,
  TRAIN_CLASS_NAMES,
  HELD_QUOTA_HELP,
  isHeldQuota,
  type Quota,
} from "@shared";
import { useQuotaOptions } from "@/hooks/useQuotas";
import { mark, say, tr, useLang } from "@/i18n";

export type SearchMode = "train" | "bus";

/** Lets a page fill in From and To, for example from a popular-route card, keeping the date and class chosen. */
export interface SearchWidgetHandle {
  fill: (from: string, to: string) => void;
}

// Typing also refreshes admin-added stations (at most every 2 minutes), so new stations appear in open tabs.
const stationOptions = (q: string): Option[] => (void loadCustomStations(), searchStations(q, 10)).map((s) => ({ value: s.code, label: s.name, sublabel: s.halt ? tr("{0} · Halt: Surya Local trains only", s.city) : `${s.city}, ${s.state}`, badge: s.code }));
const stationDisplay = (code: string) => {
  const s = getStation(code);
  return s ? `${s.name} (${s.code})` : code;
};
const cityOptions = (q: string): Option[] => searchCities(q, 10).map((c) => ({ value: c.id, label: c.name, sublabel: c.state }));
const cityDisplay = (id: string) => getCity(id)?.name ?? id;

export function validateSearch(mode: SearchMode, v: { from: string; to: string; date: string }, today = todayIST()): Record<string, string> {
  const errors: Record<string, string> = {};
  const exists = mode === "train" ? (x: string) => !!getStation(x) : (x: string) => !!getCity(x);
  if (!v.from || !exists(v.from)) errors.from = mode === "train" ? mark("Choose a departure station") : mark("Choose a departure city");
  if (!v.to || !exists(v.to)) errors.to = mode === "train" ? mark("Choose an arrival station") : mark("Choose a destination city");
  if (!errors.from && !errors.to && v.from === v.to) errors.to = mark("Origin and destination must be different");
  if (mode === "train" && !errors.from && !errors.to && getStation(v.from)?.city === getStation(v.to)?.city)
    errors.to = mark("Both stations are in the same city");
  if (!v.date) errors.date = mark("Choose a date");
  else if (v.date < today) errors.date = mark("Date cannot be in the past");
  else if (v.date > addDays(today, 120)) errors.date = mark("Bookings open 120 days in advance");
  return errors;
}

export function SearchWidget({ initialMode = "train", compact = false, initial, ref }: { initialMode?: SearchMode; compact?: boolean; initial?: Partial<{ from: string; to: string; date: string; cls: string; pax: number; quota: Quota }>; ref?: Ref<SearchWidgetHandle> }) {
  useLang();
  const quotas = useQuotaOptions();
  const navigate = useNavigate();
  const today = todayIST();
  const [mode, setMode] = useState<SearchMode>(initialMode);
  const [train, setTrain] = useState({ from: initialMode === "train" ? (initial?.from ?? "") : "", to: initialMode === "train" ? (initial?.to ?? "") : "", date: initial?.date ?? addDays(today, 1), cls: initial?.cls ?? "", quota: initial?.quota ?? ("GN" as Quota) });
  const [bus, setBus] = useState({ from: initialMode === "bus" ? (initial?.from ?? "") : "", to: initialMode === "bus" ? (initial?.to ?? "") : "", date: initial?.date ?? addDays(today, 1), pax: initial?.pax ?? 1 });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [turns, setTurns] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  const swap = useCallback(() => {
    setTurns((n) => n + 1);
    if (mode === "train") setTrain((t) => ({ ...t, from: t.to, to: t.from }));
    else setBus((b) => ({ ...b, from: b.to, to: b.from }));
  }, [mode]);

  useImperativeHandle(ref, () => ({
    fill(from, to) {
      if (mode === "train") setTrain((t) => ({ ...t, from, to }));
      else setBus((b) => ({ ...b, from, to }));
      setErrors({});
      const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      box.current?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "center" });
      box.current?.querySelector<HTMLButtonElement>("button[type=submit]")?.focus({ preventScroll: true });
    },
  }), [mode]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = mode === "train" ? train : bus;
    const errs = validateSearch(mode, v, today);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    if (mode === "train") {
      const p = new URLSearchParams({ from: train.from, to: train.to, date: train.date });
      if (train.cls) p.set("class", train.cls);
      if (train.quota !== "GN") p.set("quota", train.quota);
      navigate(`/trains/search?${p}`);
    } else {
      navigate(`/buses/search?${new URLSearchParams({ from: bus.from, to: bus.to, date: bus.date, pax: String(bus.pax) })}`);
    }
  };

  const v = mode === "train" ? train : bus;
  const set = (patch: Record<string, string | number>) => (mode === "train" ? setTrain((t) => ({ ...t, ...patch })) : setBus((b) => ({ ...b, ...patch })));

  return (
    <div ref={box} className={clsx("search-card card overflow-visible", !compact && "rounded-2xl border-white/60 shadow-[0_24px_60px_-24px_rgba(12,26,46,0.45),0_8px_20px_-12px_rgba(12,26,46,0.2)]")}>
      <div role="tablist" aria-label={tr("Transport type")} className="flex border-b border-line">
        {(
          [
            { m: "train", label: mark("Book Trains"), Icon: Train },
            { m: "bus", label: mark("Book Buses"), Icon: Bus },
          ] as const
        ).map(({ m, label, Icon }) => (
          <button
            key={m}
            role="tab"
            aria-selected={mode === m}
            onClick={() => {
              setMode(m);
              setErrors({});
            }}
            className={clsx(
              "flex flex-1 items-center justify-center gap-2 border-b-2 px-4 py-3.5 text-sm font-semibold transition-colors first:rounded-tl-2xl sm:flex-none sm:px-6",
              mode === m ? "border-sun-500 text-navy-900" : "border-transparent text-muted hover:bg-canvas hover:text-ink",
            )}
          >
            <Icon className="size-4" aria-hidden />
            {say(label)}
          </button>
        ))}
      </div>
      <form onSubmit={submit} noValidate className="grid gap-3 p-4 sm:p-5 md:grid-cols-[1fr_auto_1fr] md:items-start xl:grid-cols-[1fr_auto_1fr_11rem_11rem_auto]">
        <Autocomplete
          key={`${mode}-from`}
          label={mode === "train" ? tr("From station") : tr("From city")}
          value={v.from}
          onChange={(x) => set({ from: x })}
          search={mode === "train" ? stationOptions : cityOptions}
          display={mode === "train" ? stationDisplay : cityDisplay}
          placeholder={mode === "train" ? tr("Station name or code") : tr("e.g. Bengaluru")}
          icon={<MapPin className="size-4" />}
          error={errors.from}
        />
        <button type="button" onClick={swap} className="mx-auto mt-0 grid size-11 place-items-center rounded-full border border-line bg-white text-navy-900 shadow-sm transition-colors hover:border-sun-500 hover:bg-sun-50 hover:text-sun-600 md:mt-6" aria-label={tr("Swap origin and destination")}>
          <span className="swap-spin grid place-items-center" style={{ transform: `rotate(${turns * 180}deg)` }}>
            <ArrowLeftRight className="size-4 rotate-90 md:rotate-0" aria-hidden />
          </span>
        </button>
        <Autocomplete
          key={`${mode}-to`}
          label={mode === "train" ? tr("To station") : tr("To city")}
          value={v.to}
          onChange={(x) => set({ to: x })}
          search={mode === "train" ? stationOptions : cityOptions}
          display={mode === "train" ? stationDisplay : cityDisplay}
          placeholder={mode === "train" ? tr("Station name or code") : tr("e.g. Mysuru")}
          icon={<MapPin className="size-4" />}
          error={errors.to}
        />
        <div className="contents md:col-span-3 md:grid md:grid-cols-[1fr_1fr_auto] md:items-start md:gap-3 xl:contents">
        <div>
          <label htmlFor={`${mode}-date`} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">{mode === "train" ? tr("Journey date") : tr("Departure date")}</label>
          <div className="relative">
            <CalendarDays className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <input id={`${mode}-date`} type="date" min={today} max={addDays(today, 120)} value={v.date} onChange={(e) => set({ date: e.target.value })} className={clsx("input h-12 pl-10", errors.date && "input-error")} aria-invalid={!!errors.date || undefined} />
          </div>
          {errors.date && <p className="mt-1 text-xs text-red-600">{errors.date}</p>}
        </div>
        {mode === "train" ? (
          <div>
            <label htmlFor="train-class" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">{tr("Travel class")}</label>
            <select id="train-class" value={train.cls} onChange={(e) => setTrain((t) => ({ ...t, cls: e.target.value }))} className="input h-12">
              <option value="">{tr("All classes")}</option>
              {TRAIN_CLASSES.map((c) => (
                <option key={c} value={c}>{c} — {say(TRAIN_CLASS_NAMES[c])}</option>
              ))}
            </select>
          </div>
        ) : (
          <div>
            <label htmlFor="bus-pax" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">{tr("Passengers")}</label>
            <div className="relative">
              <Users className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <select id="bus-pax" value={bus.pax} onChange={(e) => setBus((b) => ({ ...b, pax: Number(e.target.value) }))} className="input h-12 pl-10">
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>{n} {n === 1 ? "passenger" : "passengers"}</option>
                ))}
              </select>
            </div>
          </div>
        )}
        <Button type="submit" variant="accent" size="lg" className="btn-sunrise h-12 rounded-xl md:mt-5" icon={<Search className="size-4" />}>
          {mode === "train" ? tr("Search trains") : tr("Search buses")}
        </Button>
        </div>
        {mode === "train" && (
          <fieldset className="flex flex-wrap items-center gap-2 md:col-span-3 xl:col-span-6">
            <legend className="sr-only">{tr("Booking quota")}</legend>
            {quotas.map(({ code: value, name: label }) => (
              <label key={value} className={clsx("inline-flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-royal-600", train.quota === value ? "border-sun-500 bg-sun-50 text-navy-900 shadow-sm" : "border-line text-muted hover:border-navy-700/40 hover:bg-canvas hover:text-ink")}>
                {train.quota === value && <span className="size-1.5 rounded-full bg-sun-500" aria-hidden />}
                <input type="radio" name="quota" value={value} checked={train.quota === value} onChange={() => setTrain((t) => ({ ...t, quota: value }))} className="sr-only" />
                {say(label)}
              </label>
            ))}
            {train.quota === "TQ" && <span className="text-xs text-muted">{tr("Tatkal opens 1 day before the journey · 10:00 AC / 11:00 non-AC (IST)")}</span>}
            {isHeldQuota(train.quota) && <span className="text-xs text-muted">{say(HELD_QUOTA_HELP[train.quota])}</span>}
          </fieldset>
        )}
      </form>
    </div>
  );
}
