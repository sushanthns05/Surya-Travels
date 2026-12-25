import { useState, type FormEvent } from "react";
import { clsx } from "clsx";
import { ArrowLeftRight, Minus, Plus, Search, X } from "lucide-react";
import { Button } from "@/components/common/ui";
import { addDays, todayIST } from "@shared";
import { CABINS, CABIN_LABELS, flightSearchSchema, type Cabin, type FlightSearch } from "@shared/flights";
import { mark, say, tr } from "@/i18n";
import { AirportPicker } from "./AirportPicker";

type Kind = "oneway" | "return" | "multi";
type Leg = { from: string; to: string; date: string };
const cabinLabels: Record<Cabin, string> = { economy: mark("Economy"), premium_economy: mark("Premium Economy"), business: mark("Business"), first: mark("First") };
export const cabinName = (c: string | null) => (c ? say(cabinLabels[c as Cabin] ?? CABIN_LABELS[c as Cabin] ?? c) : "");

function kindOf(s: Leg[]): Kind {
  return s.length === 1 ? "oneway" : s.length === 2 && s[0]!.from === s[1]!.to && s[0]!.to === s[1]!.from ? "return" : "multi";
}
export function FlightSearchForm({ initial, onSearch, busy }: { initial?: FlightSearch; onSearch: (q: FlightSearch) => void; busy?: boolean }) {
  const today = todayIST();
  const [kind, setKind] = useState<Kind>(initial ? kindOf(initial.slices) : "oneway");
  const [legs, setLegs] = useState<Leg[]>(initial?.slices ?? [{ from: "", to: "", date: addDays(today, 7) }]);
  const [adults, setAdults] = useState(initial?.adults ?? 1);
  const [childAges, setChildAges] = useState<number[]>(initial?.childAges ?? []);
  const [infants, setInfants] = useState(initial?.infants ?? 0);
  const [cabin, setCabin] = useState<Cabin>(initial?.cabin ?? "economy");
  const [direct, setDirect] = useState(initial?.maxStops === 0);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const first = legs[0]!;
  const setLeg = (i: number, patch: Partial<Leg>) => setLegs((l) => l.map((x, n) => (n === i ? { ...x, ...patch } : x)));
  const change = (k: Kind) => {
    setErrors({});
    setKind(k);
    if (k === "oneway") setLegs([first]);
    if (k === "return") setLegs([first, { from: first.to, to: first.from, date: addDays(first.date, 7) }]);
    if (k === "multi") setLegs([first, { from: first.to, to: "", date: addDays(first.date, 3) }]);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const slices = kind === "return" ? [first, { from: first.to, to: first.from, date: legs[1]!.date }] : legs;
    const r = flightSearchSchema.safeParse({ slices, adults, childAges, infants, cabin, ...(direct ? { maxStops: 0 } : {}) });
    const out: Record<string, string> = {};
    if (!r.success) for (const i of r.error.issues) out[i.path.join(".")] ??= i.message;
    slices.forEach((s, i) => { if (s.date && s.date < today) out[`slices.${i}.date`] = "Date cannot be in the past"; });
    setErrors(out);
    if (r.success && !Object.keys(out).length) onSearch(r.data);
  };
  const dateField = (i: number, label: string) => (
    <div>
      <label htmlFor={`flight-date-${i}`} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">{label}</label>
      <input id={`flight-date-${i}`} type="date" min={i ? legs[i - 1]!.date : today} max={addDays(today, 330)} value={legs[i]!.date} onChange={(e) => setLeg(i, { date: e.target.value })} className={clsx("input h-12", errors[`slices.${i}.date`] && "input-error")} />
      {errors[`slices.${i}.date`] && <p className="mt-1 text-xs text-red-600" role="alert">{say(errors[`slices.${i}.date`]!)}</p>}
    </div>
  );
  const shown = kind === "multi" ? legs : [first];

  return (
    <form onSubmit={submit} noValidate className="search-card card overflow-visible rounded-2xl p-4 shadow-[0_24px_60px_-24px_rgba(12,26,46,0.45),0_8px_20px_-12px_rgba(12,26,46,0.2)] sm:p-5">
      <div role="radiogroup" aria-label={tr("Trip type")} className="mb-4 flex flex-wrap gap-2">
        {([["oneway", tr("One way")], ["return", tr("Round trip")], ["multi", tr("Multi-city")]] as const).map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => change(k)} className={clsx("rounded-full border px-4 py-1.5 text-sm font-medium", kind === k ? "border-royal-600 bg-royal-50 text-royal-700" : "border-line text-muted hover:text-ink")}>{label}</button>
        ))}
      </div>
      <div className="space-y-3">
        {shown.map((l, i) => (
          <div key={i} className={clsx("grid gap-3 md:items-start", kind === "return" ? "md:grid-cols-[1fr_auto_1fr_10.5rem_10.5rem]" : "md:grid-cols-[1fr_auto_1fr_10.5rem_auto]")}>
            <AirportPicker label={tr("From")} value={l.from} onChange={(v) => setLeg(i, { from: v })} error={errors[`slices.${i}.from`]} />
            <button type="button" onClick={() => setLeg(i, { from: l.to, to: l.from })} className="mx-auto grid size-10 place-items-center rounded-full border border-line bg-white text-navy-900 hover:bg-canvas md:mt-6" aria-label={tr("Swap origin and destination")}>
              <ArrowLeftRight className="size-4 rotate-90 md:rotate-0" />
            </button>
            <AirportPicker label={tr("To")} value={l.to} onChange={(v) => setLeg(i, { to: v })} error={errors[`slices.${i}.to`]} />
            {dateField(i, tr("Departure date"))}
            {kind === "return" && legs[1] && dateField(1, tr("Return date"))}
            {kind === "multi" && legs.length > 2 && <button type="button" onClick={() => setLegs((x) => x.filter((_, n) => n !== i))} aria-label={tr("Remove flight {0}", i + 1)} className="grid size-10 place-items-center rounded-lg text-muted hover:bg-canvas md:mt-6"><X className="size-4" /></button>}
          </div>
        ))}
        {kind === "multi" && legs.length < 6 && <Button variant="ghost" size="sm" icon={<Plus className="size-4" />} onClick={() => setLegs((l) => [...l, { from: l[l.length - 1]!.to, to: "", date: l[l.length - 1]!.date }])}>{tr("Add a flight")}</Button>}
      </div>
      <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3 border-t border-line pt-4">
        <Count label={tr("Adults")} hint={tr("12 and over")} value={adults} min={1} max={9} set={setAdults} />
        <Count label={tr("Children")} hint={tr("2 to 11")} value={childAges.length} min={0} max={8} set={(n) => setChildAges((a) => (n > a.length ? [...a, 8] : a.slice(0, n)))} />
        {childAges.map((age, i) => (
          <label key={i} className="text-xs font-semibold text-muted">
            <span className="mb-1 block">{tr("Age of child {0}", i + 1)}</span>
            <select className="input w-20 py-2" value={age} onChange={(e) => setChildAges((a) => a.map((x, n) => (n === i ? Number(e.target.value) : x)))}>{Array.from({ length: 10 }, (_, n) => <option key={n} value={n + 2}>{n + 2}</option>)}</select>
          </label>
        ))}
        <Count label={tr("Infants")} hint={tr("Under 2, on a lap")} value={infants} min={0} max={4} set={setInfants} />
        <label className="text-xs font-semibold text-muted">
          <span className="mb-1 block">{tr("Cabin")}</span>
          <select className="input py-2" value={cabin} onChange={(e) => setCabin(e.target.value as Cabin)}>{CABINS.map((c) => <option key={c} value={c}>{cabinName(c)}</option>)}</select>
        </label>
        <label className="flex items-center gap-2 pb-2.5 text-sm"><input type="checkbox" checked={direct} onChange={(e) => setDirect(e.target.checked)} className="size-4 accent-royal-600" />{tr("Non-stop only")}</label>
        <Button type="submit" variant="accent" size="lg" loading={busy} icon={<Search className="size-4" />} className="btn-sunrise w-full rounded-xl sm:ml-auto sm:w-auto">{tr("Search flights")}</Button>
      </div>
      {(errors.adults || errors.infants) && <p className="mt-2 text-sm text-red-600" role="alert">{say(errors.adults ?? errors.infants!)}</p>}
    </form>
  );
}

function Count({ label, hint, value, min, max, set }: { label: string; hint: string; value: number; min: number; max: number; set: (n: number) => void }) {
  const btn = "grid size-9 place-items-center rounded-lg border border-line hover:bg-canvas disabled:opacity-40";
  return (
    <div role="group" aria-label={label}>
      <p className="text-xs font-semibold text-muted">{label} <span className="font-normal">{hint}</span></p>
      <div className="mt-1 flex items-center gap-2">
        <button type="button" className={btn} disabled={value <= min} onClick={() => set(value - 1)} aria-label={tr("Fewer: {0}", label)}><Minus className="size-4" /></button>
        <span className="w-5 text-center font-semibold tabular-nums" aria-live="polite">{value}</span>
        <button type="button" className={btn} disabled={value >= max} onClick={() => set(value + 1)} aria-label={tr("More: {0}", label)}><Plus className="size-4" /></button>
      </div>
    </div>
  );
}
