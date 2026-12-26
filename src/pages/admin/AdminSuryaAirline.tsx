/** Surya Airlines' own desk: the timetable with seats and fares, and the running of each day's departures. */
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { Plus, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Modal, SelectInput, Spinner, TextInput } from "@/components/common/ui";
import { AirportPicker } from "@/components/flights/AirportPicker";
import { airportTime } from "@/components/flights/bits";
import { useAsync } from "@/hooks/useAsync";
import { watchLocation, type LocationFix } from "@/native/platform";
import { errorMessage } from "@/services/api";
import { aviation } from "@/services/flights";
import { addDays, formatINR, todayIST } from "@shared";
import { CABIN_LABELS, CABINS, type Cabin } from "@shared/flights";
import { DRAFT_HELD, DRAFT_LAST_DATE, DRAFT_REGIONS, regionOf, suryaDraft, suryaPlace, type DraftRegion } from "@shared/suryaDraft";
import { SURYA_OPENS, DEPARTURE_STEPS, STEP_LABELS, suryaFlightSchema, WEEKDAYS, type DepartureStep, type DepartureUpdate, type SuryaDepartureRow, type SuryaFlight } from "@shared/suryaFlights";
import { useCanEdit } from "./AdminApp";
import { AdminSection, TableWrap } from "./adminCommon";

interface CabinForm { cabin: Cabin; seats: string; fare: string; tax: string; infant: string; checkedBags: string; cabinBags: string }
interface Form extends Omit<SuryaFlight, "cabins" | "arriveDay" | "refund"> { arriveDay: string; cabins: CabinForm[]; refundable: boolean; refundFee: string; refundHours: string }
const newCabin = (cabin: Cabin): CabinForm => ({ cabin, seats: "", fare: "", tax: "", infant: "", checkedBags: "", cabinBags: "" });
/** Everything that is a business decision starts empty: nothing here suggests a time, a fare or a number of seats. */
const blank = (): Form => ({ number: "", from: "", to: "", departTime: "", arriveTime: "", arriveDay: "0", days: [], firstDate: "", lastDate: "", aircraft: "", fromTerminal: "", toTerminal: "", cabins: [newCabin("economy")], refundable: true, refundFee: "", refundHours: "", onSale: false });
const rs = (paise: number) => String(paise / 100);
const toForm = (f: SuryaFlight): Form => ({ ...f, arriveDay: String(f.arriveDay), cabins: f.cabins.map((c) => ({ cabin: c.cabin, seats: String(c.seats), fare: rs(c.farePaise), tax: rs(c.taxPaise), infant: rs(c.infantPaise), checkedBags: String(c.checkedBags), cabinBags: String(c.cabinBags) })), refundable: f.refund.allowed, refundFee: rs(f.refund.feePaise), refundHours: String(f.refund.untilHours) });
// An empty box is a missing answer, not a zero.
const number = (s: string) => (s.trim() === "" ? undefined : Number(s));
const paise = (s: string) => (s.trim() === "" ? undefined : Math.round(Number(s) * 100));
const fromForm = (f: Form) => suryaFlightSchema.safeParse({ ...f, arriveDay: Number(f.arriveDay), cabins: f.cabins.map((c) => ({ cabin: c.cabin, seats: number(c.seats), farePaise: paise(c.fare), taxPaise: paise(c.tax), infantPaise: paise(c.infant), checkedBags: number(c.checkedBags), cabinBags: number(c.cabinBags) })), refund: { allowed: f.refundable, feePaise: f.refundable ? paise(f.refundFee) : 0, untilHours: f.refundable ? number(f.refundHours) : 0 } });
const NAMES: Record<string, string> = { farePaise: "fare", taxPaise: "tax", infantPaise: "infant", feePaise: "refundFee", untilHours: "refundHours" };

export function AdminSuryaAirline() {
  const canEdit = useCanEdit();
  const [params] = useSearchParams();
  const [part, setPart] = useState<"day" | "timetable">(params.get("tab") === "surya" ? "timetable" : "day");
  return (
    <div className="space-y-4">
      <div className="flex gap-2"><Button size="sm" variant={part === "day" ? "primary" : "outline"} onClick={() => setPart("day")}>Departures of a day</Button><Button size="sm" variant={part === "timetable" ? "primary" : "outline"} onClick={() => setPart("timetable")}>Timetable, seats and fares</Button></div>
      {part === "day" ? <Day canEdit={canEdit} /> : <Timetable canEdit={canEdit} />}
    </div>
  );
}

function Timetable({ canEdit }: { canEdit: boolean }) {
  const r = useAsync(() => aviation<{ flights: SuryaFlight[] }>("listSuryaFlights"), []);
  const [form, setForm] = useState<{ value: Form; isNew: boolean } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [draft, setDraft] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const missing = r.data ? suryaDraft("", "").filter((d) => !r.data!.flights.some((f) => f.number === d.number)) : [];
  const [find, setFind] = useState("");
  const [limit, setLimit] = useState(50);
  const words = find.trim().toLowerCase();
  const list = (r.data?.flights ?? []).filter((f) => !words || `${f.number} ${f.from} ${f.to} ${suryaPlace(f.from)} ${suryaPlace(f.to)} ${regionOf(f.number)} ${f.onSale ? "open" : "closed"}`.toLowerCase().includes(words));
  /** Opens or closes every flight the search box leaves in the list. */
  const setAll = async (open: boolean) => {
    const numbers = list.filter((f) => f.onSale !== open).map((f) => f.number);
    if (!window.confirm(open ? `Open ${numbers.length} flights for booking, with the times and prices in this list?` : `Close ${numbers.length} flights for booking? Tickets already sold stay valid.`)) return;
    setBusy("all");
    setSaved(null);
    setFailed(null);
    try {
      const a = await aviation<{ changed: number }>("openSuryaFlights", { numbers, open });
      setSaved(`${a.changed} flights are now ${open ? "open" : "closed"} for booking.`);
    } catch (e) { setFailed(errorMessage(e)); } finally { await r.refresh(); setBusy(null); }
  };
  const sell = async (f: SuryaFlight) => {
    if (!f.onSale && !window.confirm(`Open for booking: SURYA ${f.number}, ${f.from} to ${f.to}, ${f.departTime} to ${f.arriveTime}, from ${f.firstDate} to ${f.lastDate}, for ${f.cabins.map((c) => formatINR(c.farePaise + c.taxPaise)).join(" / ")}?`)) return;
    setBusy(f.number);
    setSaved(null);
    setFailed(null);
    try {
      await aviation("saveSuryaFlight", { flight: { ...f, onSale: !f.onSale }, isNew: false });
      setSaved(`SURYA ${f.number} is ${f.onSale ? "closed" : "open"} for booking.`);
      await r.refresh();
    } catch (e) { setFailed(errorMessage(e)); } finally { setBusy(null); }
  };
  return (
    <AdminSection title="Surya Airlines timetable" actions={canEdit && <div className="flex flex-wrap gap-2">{missing.length > 0 && <Button size="sm" variant="outline" onClick={() => { setSaved(null); setDraft(true); }}>Load the draft timetable</Button>}<Button size="sm" icon={<Plus className="size-4" />} onClick={() => { setSaved(null); setForm({ value: blank(), isNew: true }); }}>Add a flight</Button></div>}>
      <div className="space-y-3 p-4 text-sm"><p className="text-muted">Only flights entered here are shown as Surya Airlines. Customers see a flight once it is open for booking.</p>{saved && <Alert kind="success">{saved}</Alert>}{(failed ?? r.error) && <Alert kind="error">{failed ?? r.error}</Alert>}
        {!!r.data?.flights.length && <div className="flex flex-wrap items-end gap-2"><div className="w-full sm:w-72"><TextInput label="Find flights" hint="City, country, region, number, open or closed" value={find} onChange={(e) => { setFind(e.target.value); setLimit(50); }} /></div>{canEdit && [true, false].map((open) => { const n = list.filter((f) => f.onSale !== open).length; return n > 0 && <Button key={String(open)} size="sm" variant="outline" disabled={!!busy} loading={busy === "all"} onClick={() => void setAll(open)}>{open ? `Open ${n} for booking` : `Close ${n}`}</Button>; })}</div>}
      </div>
      {!r.data ? !r.error && <Spinner /> : !r.data.flights.length ? <p className="p-6 text-center text-sm text-muted">No flights yet.</p> : (
        <TableWrap><table className="table-base min-w-[52rem]"><thead><tr>{["Flight", "Route", "Times", "Days", "Dates", "Seats and fare with tax", ""].map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{list.slice(0, limit).map((f) => (
          <tr key={f.number}><td><b>SURYA {f.number}</b><span className="mt-1 block"><Badge tone={f.onSale ? "green" : "neutral"}>{f.onSale ? "Open for booking" : "Closed"}</Badge></span></td><td>{f.from} to {f.to}<span className="block text-xs text-muted">{suryaPlace(f.from)} to {suryaPlace(f.to)}</span></td><td className="tabular-nums">{f.departTime} to {f.arriveTime}{f.arriveDay !== 0 && ` (${f.arriveDay > 0 ? "+" : ""}${f.arriveDay} day)`}</td><td>{f.days.length === 7 ? "Daily" : f.days.map((d) => WEEKDAYS[d]).join(", ")}</td><td className="tabular-nums">{f.firstDate} to {f.lastDate}</td><td>{f.cabins.map((c) => <span key={c.cabin} className="block">{CABIN_LABELS[c.cabin]}: {c.seats} seats, {formatINR(c.farePaise + c.taxPaise)}</span>)}</td><td>{canEdit && <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => { setSaved(null); setForm({ value: toForm(f), isNew: false }); }}>Change</Button><Button size="sm" variant="outline" loading={busy === f.number} disabled={!!busy} onClick={() => void sell(f)}>{f.onSale ? "Close booking" : "Open for booking"}</Button></div>}</td></tr>
        ))}</tbody></table></TableWrap>
      )}
      {list.length > limit && <div className="p-4 text-center text-sm"><p className="mb-2 text-muted">{limit} of {list.length} flights</p><Button size="sm" variant="outline" onClick={() => setLimit(limit + 100)}>Show more</Button></div>}
      <Modal open={!!form} onClose={() => setForm(null)} title={form?.isNew ? "Add a Surya Airlines flight" : `Change SURYA ${form?.value.number ?? ""}`} size="xl">{form && <FlightForm start={form.value} isNew={form.isNew} onSaved={(text) => { setForm(null); setSaved(text); void r.refresh(); }} />}</Modal>
      <Modal open={draft} onClose={() => setDraft(false)} title="Load the draft timetable" size="xl">{draft && <DraftForm flights={missing} onLoaded={(text) => { setDraft(false); setSaved(text); void r.refresh(); }} />}</Modal>
    </AdminSection>
  );
}

function DraftForm({ flights, onLoaded }: { flights: SuryaFlight[]; onLoaded: (text: string) => void }) {
  const [dates, setDates] = useState({ firstDate: todayIST() > SURYA_OPENS ? todayIST() : SURYA_OPENS, lastDate: todayIST() < DRAFT_LAST_DATE ? DRAFT_LAST_DATE : "" });
  const [region, setRegion] = useState<DraftRegion | "all">("all");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [gone, setGone] = useState<string[]>([]);
  const left = flights.filter((f) => !gone.includes(f.number));
  const count = (x: DraftRegion) => left.filter((f) => regionOf(f.number) === x).length;
  const list = left.filter((f) => region === "all" || regionOf(f.number) === region);
  const load = async () => {
    setError(null);
    let added = 0;
    try {
      for (const x of DRAFT_REGIONS.filter((x) => (region === "all" || region === x) && count(x))) {
        setBusy(x);
        added += (await aviation<{ added: number }>("loadSuryaDraft", { ...dates, region: x })).added;
        setGone((g) => [...g, ...flights.filter((f) => regionOf(f.number) === x).map((f) => f.number)]);
      }
      onLoaded(`Added ${added} flights. They are closed: check them and add the airport charges, then open them for booking.`);
    } catch (e) { setError(`${added} flights were added. ${errorMessage(e)}`); } finally { setBusy(null); }
  };
  return (
    <div className="space-y-4 text-sm">
      <Alert kind="info">These times, seats and fares are suggestions. The flights are added as "Closed", and customers do not see them until you open them for booking. Only India's GST is included: add each airport's charges and other countries' taxes first.{flights.some((f) => regionOf(f.number) !== "India") && ` Not included because of flight bans or safety warnings: ${Object.values(DRAFT_HELD).join(", ")}.`}</Alert>
      <div className="grid gap-3 sm:grid-cols-3"><SelectInput label="Region" value={region} onChange={(e) => setRegion(e.target.value as DraftRegion | "all")} options={[{ value: "all", label: `All regions (${left.length})` }, ...DRAFT_REGIONS.filter(count).map((x) => ({ value: x, label: `${x} (${count(x)})` }))]} /><TextInput label="First date" type="date" min={todayIST()} value={dates.firstDate} onChange={(e) => setDates({ ...dates, firstDate: e.target.value })} /><TextInput label="Last date" type="date" min={dates.firstDate || todayIST()} value={dates.lastDate} onChange={(e) => setDates({ ...dates, lastDate: e.target.value })} /></div>
      <div className="max-h-80 overflow-y-auto"><TableWrap><table className="table-base min-w-[36rem]"><thead><tr>{["Flight", "Route", "Times", "Economy seats", "Fare and GST"].map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{list.map((f) => <tr key={f.number}><td><b>SURYA {f.number}</b></td><td>{f.from} to {f.to}<span className="block text-xs text-muted">{suryaPlace(f.from)} to {suryaPlace(f.to)}</span></td><td className="tabular-nums">{f.departTime} to {f.arriveTime}{f.arriveDay !== 0 && ` (+${f.arriveDay} day)`}</td><td>{f.cabins[0]!.seats}</td><td>{formatINR(f.cabins[0]!.farePaise)} + {formatINR(f.cabins[0]!.taxPaise)}</td></tr>)}</tbody></table></TableWrap></div>
      {error && <Alert kind="error">{error}</Alert>}
      <Button loading={!!busy} disabled={!dates.firstDate || !dates.lastDate || !list.length} onClick={() => void load()}>{busy ? `Adding ${busy}` : `Add ${list.length} flights, closed for booking`}</Button>
    </div>
  );
}

function FlightForm({ start, isNew, onSaved }: { start: Form; isNew: boolean; onSaved: (text: string) => void }) {
  const [f, setF] = useState(start);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (o: Partial<Form>) => setF((x) => ({ ...x, ...o }));
  const cabin = (i: number, o: Partial<CabinForm>) => set({ cabins: f.cabins.map((c, n) => (n === i ? { ...c, ...o } : c)) });
  const text = (k: "number" | "aircraft" | "fromTerminal" | "toTerminal" | "refundFee" | "refundHours", label: string, hint?: string) => <TextInput label={label} hint={hint} value={f[k]} error={errors[k]} onChange={(e) => set({ [k]: e.target.value })} />;
  const save = async () => {
    const parsed = fromForm(f);
    if (!parsed.success) return setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path.filter((p) => p !== "refund").map((p) => NAMES[String(p)] ?? p).join("."), i.message === "Required" || i.code === "invalid_type" ? "Fill this in" : i.message])));
    setErrors({});
    setBusy(true);
    try {
      const a = await aviation<{ minutes: number }>("saveSuryaFlight", { flight: parsed.data, isNew });
      onSaved(`Saved SURYA ${parsed.data.number}. Flying time: ${Math.floor(a.minutes / 60)} h ${a.minutes % 60} min.`);
    } catch (e) { setErrors({ _: errorMessage(e) }); } finally { setBusy(false); }
  };
  const free = CABINS.filter((c) => !f.cabins.some((x) => x.cabin === c));
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <TextInput label="Flight number" hint="1 to 9999" inputMode="numeric" disabled={!isNew} value={f.number} error={errors.number} onChange={(e) => set({ number: e.target.value })} />
        <AirportPicker label="From" value={f.from} onChange={(from) => set({ from })} error={errors.from} />
        <AirportPicker label="To" value={f.to} onChange={(to) => set({ to })} error={errors.to} />
        <TextInput label="Leaves (time at that airport)" type="time" value={f.departTime} error={errors.departTime} onChange={(e) => set({ departTime: e.target.value })} />
        <TextInput label="Arrives (time at that airport)" type="time" value={f.arriveTime} error={errors.arriveTime} onChange={(e) => set({ arriveTime: e.target.value })} />
        <SelectInput label="Arrives on" value={f.arriveDay} onChange={(e) => set({ arriveDay: e.target.value })} options={[{ value: "0", label: "The same date" }, { value: "1", label: "The next date" }, { value: "2", label: "Two dates later" }, { value: "-1", label: "The date before (across the date line)" }]} />
        <TextInput label="First date" type="date" value={f.firstDate} error={errors.firstDate} onChange={(e) => set({ firstDate: e.target.value })} />
        <TextInput label="Last date" type="date" value={f.lastDate} error={errors.lastDate} onChange={(e) => set({ lastDate: e.target.value })} />
        {text("aircraft", "Aircraft type", "As it should be shown, or empty")}
        {text("fromTerminal", "Terminal at departure", "Leave empty if not known")}
        {text("toTerminal", "Terminal at arrival", "Leave empty if not known")}
      </div>
      <fieldset><legend className="mb-2 text-sm font-semibold">Runs on</legend><div className="flex flex-wrap gap-3">{WEEKDAYS.map((d, i) => <label key={d} className="flex items-center gap-1.5 text-sm"><input type="checkbox" className="size-4 accent-royal-600" checked={f.days.includes(i)} onChange={() => set({ days: f.days.includes(i) ? f.days.filter((x) => x !== i) : [...f.days, i] })} />{d}</label>)}</div>{errors.days && <p className="mt-1 text-sm text-red-600">{errors.days}</p>}</fieldset>
      {f.cabins.map((c, i) => {
        const box = (k: Exclude<keyof CabinForm, "cabin">, label: string) => <TextInput label={label} inputMode="decimal" value={c[k]} error={errors[`cabins.${i}.${k}`]} onChange={(e) => cabin(i, { [k]: e.target.value })} />;
        return (
          <fieldset key={c.cabin} className="rounded-lg border border-line p-4">
            <div className="mb-3 flex items-end justify-between gap-3"><SelectInput label="Cabin" value={c.cabin} onChange={(e) => cabin(i, { cabin: e.target.value as Cabin })} options={[c.cabin, ...free].map((x) => ({ value: x, label: CABIN_LABELS[x] }))} />{f.cabins.length > 1 && <Button size="sm" variant="outline" icon={<Trash2 className="size-4" />} onClick={() => set({ cabins: f.cabins.filter((_, n) => n !== i) })}>Remove</Button>}</div>
            <div className="grid gap-3 sm:grid-cols-3">{box("seats", "Seats to book")}{box("fare", "Fare per person (₹)")}{box("tax", "Taxes per person (₹)")}{box("infant", "Infant without a seat (₹)")}{box("checkedBags", "Checked bags")}{box("cabinBags", "Cabin bags")}</div>
          </fieldset>
        );
      })}
      {free.length > 0 && <Button size="sm" variant="outline" icon={<Plus className="size-4" />} onClick={() => set({ cabins: [...f.cabins, newCabin(free[0]!)] })}>Add a cabin</Button>}
      <div className="space-y-3"><label className="flex gap-2 text-sm font-medium"><input type="checkbox" className="mt-0.5 size-4 accent-royal-600" checked={f.refundable} onChange={(e) => set({ refundable: e.target.checked })} />Customers can cancel for a refund</label><p className="text-xs text-muted">Within 48 hours of booking the full fare is always refunded, if the flight was at least 7 days away when booked (15 days for a flight abroad).</p>{f.refundable && <div className="grid gap-3 sm:grid-cols-2">{text("refundFee", "Charge per seat (₹)")}{text("refundHours", "Until how many hours before departure")}</div>}</div>
      <label className="flex gap-2 text-sm font-medium"><input type="checkbox" className="mt-0.5 size-4 accent-royal-600" checked={f.onSale} onChange={(e) => set({ onSale: e.target.checked })} />Open this flight for booking on the website</label>
      {(errors._ || errors.cabins || Object.keys(errors).length > 0) && <Alert kind="error">{errors._ ?? errors.cabins ?? "Please check the marked fields."}</Alert>}
      <Button loading={busy} onClick={() => void save()}>Save flight</Button>
    </div>
  );
}

function Day({ canEdit }: { canEdit: boolean }) {
  const [date, setDate] = useState(todayIST());
  const r = useAsync(() => aviation<{ departures: SuryaDepartureRow[] }>("listSuryaDepartures", { date }), [date]);
  const [open, setOpen] = useState<string | null>(null);
  const row = r.data?.departures.find((d) => d.number === open && d.date === date);
  return (
    <AdminSection title="Surya Airlines departures">
      <div className="flex flex-wrap items-end gap-2 p-4"><Button size="sm" variant="outline" onClick={() => setDate(addDays(date, -1))}>Day before</Button><TextInput label="Date" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /><Button size="sm" variant="outline" onClick={() => setDate(addDays(date, 1))}>Day after</Button></div>
      {r.error && <Alert kind="error" className="m-4">{r.error}</Alert>}
      {!r.data ? !r.error && <Spinner /> : !r.data.departures.length ? <p className="p-6 text-center text-sm text-muted">No Surya Airlines flights on this date.</p> : (
        <TableWrap><table className="table-base min-w-[48rem]"><thead><tr>{["Flight", "Leaves", "Seats", "Now", "Last position", ""].map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{r.data.departures.map((d) => (
          <tr key={d.number}><td><b>SURYA {d.number}</b><span className="block text-xs text-muted">{d.from} to {d.to}</span></td><td className="tabular-nums">{airportTime(d.departEpoch, d.zone)}{d.update.delayMin > 0 && <span className="block text-xs text-amber-800">{d.update.delayMin} min late</span>}</td><td>{d.cabins.map((c) => <span key={c.cabin} className="block">{CABIN_LABELS[c.cabin]}: {c.sold} of {c.seats} sold{c.held > 0 && `, ${c.held} being paid for`}</span>)}</td><td>{d.cancelled ? <Badge tone="red">Cancelled</Badge> : <Badge tone="blue">{STEP_LABELS[d.update.step]}</Badge>}</td><td className="text-xs">{d.position ? `${d.position.lat.toFixed(2)}, ${d.position.lon.toFixed(2)} at ${airportTime(d.position.at, d.zone)}` : "None"}</td><td>{canEdit && !d.cancelled && <Button size="sm" variant="outline" onClick={() => setOpen(d.number)}>Open</Button>}</td></tr>
        ))}</tbody></table></TableWrap>
      )}
      <Modal open={!!row} onClose={() => { setOpen(null); void r.refresh(); }} title={row ? `SURYA ${row.number}, ${row.date}` : ""} size="xl">{row && <Departure key={`${row.number}${row.date}`} d={row} reload={r.refresh} onClosed={() => setOpen(null)} />}</Modal>
    </AdminSection>
  );
}

function Departure({ d, reload, onClosed }: { d: SuryaDepartureRow; reload: () => Promise<void>; onClosed: () => void }) {
  const [u, setU] = useState<Omit<DepartureUpdate, "delayMin"> & { delayMin: string }>({ ...d.update, delayMin: String(d.update.delayMin) });
  const [msg, setMsg] = useState<{ kind: "success" | "error" | "warning"; text: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [reason, setReason] = useState("");
  const act = async (name: string, work: () => Promise<{ kind: "success" | "warning"; text: string }>) => {
    setBusy(name);
    setMsg(null);
    try { setMsg(await work()); await reload(); } catch (e) { setMsg({ kind: "error", text: errorMessage(e) }); } finally { setBusy(""); }
  };
  const box = (k: "fromTerminal" | "fromGate" | "toTerminal" | "toGate" | "belt" | "registration", label: string) => <TextInput label={label} value={u[k]} onChange={(e) => setU({ ...u, [k]: e.target.value })} />;
  return (
    <div className="space-y-5 text-sm">
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <div className="grid gap-3 sm:grid-cols-3">
        <SelectInput label="What has happened" value={u.step} onChange={(e) => setU({ ...u, step: e.target.value as DepartureStep })} options={DEPARTURE_STEPS.map((s) => ({ value: s, label: STEP_LABELS[s] }))} />
        <TextInput label="Late by (minutes)" inputMode="numeric" value={u.delayMin} onChange={(e) => setU({ ...u, delayMin: e.target.value })} />
        {box("registration", "Aircraft registration")}{box("fromTerminal", `Terminal at ${d.from}`)}{box("fromGate", `Gate at ${d.from}`)}{box("toTerminal", `Terminal at ${d.to}`)}{box("toGate", `Gate at ${d.to}`)}{box("belt", "Baggage belt")}
      </div>
      <p className="text-muted">Save each step when it really happens: the time you save it is shown to customers as the actual time, and booked passengers are told.</p>
      <Button loading={busy === "save"} disabled={!!busy || !/^\d{1,4}$/.test(u.delayMin)} onClick={() => void act("save", async () => { await aviation("updateSuryaDeparture", { ...u, delayMin: Number(u.delayMin) }); return { kind: "success", text: "Saved." }; })}>Save</Button>
      {["LEFT_GATE", "TOOK_OFF", "LANDED"].includes(d.update.step) && <SendPosition number={d.number} date={d.date} />}
      {!["TOOK_OFF", "LANDED", "ARRIVED"].includes(d.update.step) && (
        <div className="rounded-lg border border-red-200 p-4"><p className="mb-2">Cancel this departure. Bookings on it: <b>{d.bookings}</b>. Each one is cancelled and refunded in full. This cannot be undone.</p><TextInput label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} /><Button className="mt-3" variant="danger" loading={busy === "cancel"} disabled={!!busy || reason.trim().length < 3} onClick={() => { if (window.confirm(`Cancel SURYA ${d.number} on ${d.date} and refund ${d.bookings} booking(s) in full?`)) void act("cancel", async () => { const x = await aviation<{ refunded: number; toCheck: string[] }>("cancelSuryaDeparture", { number: d.number, date: d.date, reason: reason.trim(), confirm: "CANCEL" }); if (!x.toCheck.length) onClosed(); return x.toCheck.length ? { kind: "warning", text: `Cancelled. ${x.refunded} refunded in full. Settle these yourself in Bookings: ${x.toCheck.join(", ")}` } : { kind: "success", text: `Cancelled. ${x.refunded} refunded in full.` }; }); }}>Cancel this departure</Button></div>
      )}
    </div>
  );
}

/** Sends this device's own GPS readings while the window is open. For a device on board, with a connection. */
function SendPosition({ number, date }: { number: string; date: string }) {
  const [on, setOn] = useState(false);
  const [state, setState] = useState<{ sent: number; text: string; bad: boolean }>({ sent: 0, text: "Waiting for a GPS reading", bad: false });
  const last = useRef(0);
  const send = useCallback(async (p: LocationFix) => {
    if (Date.now() - last.current < 15_000) return;
    last.current = Date.now();
    try {
      await aviation("reportSuryaPosition", { number, date, lat: p.latitude, lon: p.longitude, altitudeFt: p.altitude == null ? null : p.altitude * 3.28084, speedKt: p.speed === null || Number.isNaN(p.speed) ? null : p.speed * 1.94384, heading: p.heading === null || Number.isNaN(p.heading) ? null : p.heading });
      setState((s) => ({ sent: s.sent + 1, text: `Last sent: ${p.latitude.toFixed(3)}, ${p.longitude.toFixed(3)}`, bad: false }));
    } catch (e) { setState((s) => ({ ...s, text: errorMessage(e), bad: true })); }
  }, [number, date]);
  useEffect(() => {
    if (!on) return;
    let off = false;
    let stop = () => {};
    void watchLocation((p) => void send(p), (text) => setState((s) => ({ ...s, text, bad: true }))).then((x) => { if (off) x(); else stop = x; });
    return () => { off = true; stop(); };
  }, [on, send]);
  return (
    <div className="rounded-lg border border-line p-4">
      <p className="font-semibold">Live position</p>
      <p className="mb-3 text-muted">Use this only on a device that is on board this flight and has an internet connection, with the airline's permission. Customers see the readings as the aircraft's live position. Keep this window open.</p>
      <Button variant={on ? "danger" : "outline"} onClick={() => setOn((v) => !v)}>{on ? "Stop sending" : "Send this device's position"}</Button>
      {on && <p className={`mt-2 ${state.bad ? "text-red-600" : "text-muted"}`} role="status">{state.text}. Sent: {state.sent}</p>}
    </div>
  );
}
