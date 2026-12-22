import { useEffect, useState } from "react";
import { Database, Plus, Trash2 } from "lucide-react";
import { Alert, Button, PageHeader, Spinner, TextInput } from "@/components/common/ui";
import { useAuth } from "@/contexts/AuthContext";
import { adminApi, errorMessage } from "@/services/api";
import { DEFAULT_SMART_FARE_RULES, TATKAL_CHARGE_RUPEES, TRAIN_CLASSES, DEFAULT_BOOKING_SETTINGS, type BookingSettings, type CancellationRules, type CancellationSlab, type FeeSettings, type SmartFareRules } from "@shared";

interface Ops { fees: FeeSettings; cancellation: CancellationRules; smartFare?: SmartFareRules; booking?: BookingSettings }

const FEE_FIELDS: [keyof FeeSettings, string][] = [
  ["convenienceFeeFlatRupees", "Convenience fee — flat per booking (₹)"],
  ["convenienceFeePercent", "Convenience fee — % of fare"],
  ["gstPercentOnFee", "GST on convenience fee (%)"],
  ["holdMinutes", "Seat hold before checkout (minutes)"],
  ["paymentWindowMinutes", "Payment window after booking (minutes)"],
  ["maxTrainPassengers", "Max passengers per train booking"],
  ["maxBusSeats", "Max seats per bus booking"],
  ["bookingWindowDays", "Advance booking window (days)"],
];

export function AdminSettings() {
  const { role } = useAuth();
  const isSuper = role === "super_admin";
  const [s, setS] = useState<Ops | null>(null);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    adminApi<Ops>("getOperationsSettings").then(setS).catch((e) => setMsg({ kind: "error", text: errorMessage(e) }));
  }, []);

  const save = async () => {
    if (!s) return;
    setBusy(true); setMsg(null);
    try {
      const r = await adminApi<{ confirmedFromWaitlist?: number }>("updateOperationsSettings", s);
      const moved = r.confirmedFromWaitlist;
      setMsg({ kind: "success", text: `Operational settings saved. They apply to new quotes and bookings within a minute.${moved === undefined ? "" : ` Segment-wise booking is on: ${moved} waiting passenger${moved === 1 ? "" : "s"} got a confirmed berth.`}` });
    } catch (e) { setMsg({ kind: "error", text: errorMessage(e) }); } finally { setBusy(false); }
  };

  const slabEditor = (mode: "train" | "bus") => {
    const slabs = s!.cancellation[mode];
    const setSlabs = (next: CancellationSlab[]) => setS({ ...s!, cancellation: { ...s!.cancellation, [mode]: next } });
    return (
      <div>
        <h3 className="mb-2 font-semibold capitalize">{mode} cancellation refunds</h3>
        <div className="space-y-2">
          {slabs.map((sl, i) => (
            <div key={i} className="flex items-center gap-2 text-sm">
              <span className="w-24 text-muted">If ≥</span>
              <input aria-label={`${mode} slab ${i + 1} hours`} type="number" className="input h-9 w-20" disabled={!isSuper} value={sl.hoursBefore} onChange={(e) => setSlabs(slabs.map((x, j) => (j === i ? { ...x, hoursBefore: Number(e.target.value) } : x)))} />
              <span className="text-muted">hours before departure, refund</span>
              <input aria-label={`${mode} slab ${i + 1} percent`} type="number" className="input h-9 w-20" disabled={!isSuper} value={sl.refundPercent} onChange={(e) => setSlabs(slabs.map((x, j) => (j === i ? { ...x, refundPercent: Number(e.target.value) } : x)))} />
              <span className="text-muted">%</span>
              {isSuper && slabs.length > 1 && <button aria-label="Remove slab" className="text-red-700" onClick={() => setSlabs(slabs.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button>}
            </div>
          ))}
        </div>
        {isSuper && <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => setSlabs([...slabs, { hoursBefore: 0, refundPercent: 0 }])}>Add slab</Button>}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Settings" subtitle={isSuper ? "Fees, holds, limits and cancellation rules. Changes are audited." : "Only a Super Admin can change these settings."} />
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {!s ? <Spinner /> : (
        <>
          <section className="card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
            {FEE_FIELDS.map(([k, label]) => (
              <TextInput key={k} label={label} type="number" disabled={!isSuper} value={String(s.fees[k])} onChange={(e) => setS({ ...s, fees: { ...s.fees, [k]: Number(e.target.value) } })} />
            ))}
          </section>
          <section className="card grid gap-6 p-4 lg:grid-cols-2">
            {slabEditor("train")}
            {slabEditor("bus")}
            <div className="lg:col-span-2">
              <h3 className="mb-2 font-semibold">Minimum train cancellation charge per passenger (₹)</h3>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
                {TRAIN_CLASSES.map((c) => (
                  <TextInput key={c} label={c} type="number" disabled={!isSuper} value={String(s.cancellation.trainFlatChargeRupees[c] ?? 0)} onChange={(e) => setS({ ...s, cancellation: { ...s.cancellation, trainFlatChargeRupees: { ...s.cancellation.trainFlatChargeRupees, [c]: Number(e.target.value) } } })} />
                ))}
              </div>
            </div>
          </section>
          <BookingRules value={s.booking ?? DEFAULT_BOOKING_SETTINGS} disabled={!isSuper} onChange={(booking) => setS({ ...s, booking })} />
          <SmartFareEditor value={s.smartFare ?? DEFAULT_SMART_FARE_RULES} disabled={!isSuper} onChange={(smartFare) => setS({ ...s, smartFare })} />
          {isSuper && <Button loading={busy} onClick={save}>Save settings</Button>}
        </>
      )}
      {isSuper && <DemoCatalog />}
    </div>
  );
}

interface BerthCheck { runs: number; outOfDate: number; berths: number; conflicts: { startDate: string; classCode: string; coach: string; berth: number; references: string[] }[] }

/** How berths are sold and what every booking must include. */
function BookingRules({ value, disabled, onChange }: { value: BookingSettings; disabled: boolean; onChange: (v: BookingSettings) => void }) {
  const [check, setCheck] = useState<BerthCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true); setError(null); setCheck(null);
    try { setCheck(await adminApi<BerthCheck>("checkBerthRecords")); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <section className="card space-y-4 p-4 text-sm">
      <h3 className="font-semibold">Booking rules</h3>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5" disabled={disabled} checked={value.requireIdProof} onChange={(e) => onChange({ ...value, requireIdProof: e.target.checked })} />
        <span><b>Photo ID is compulsory.</b> <span className="text-muted">Every booking needs the ID type and last 4 characters for one passenger aged 12 or over. Staff check the original on board. Full ID numbers are never collected.</span></span>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5" disabled={disabled} checked={value.segmentWise} onChange={(e) => onChange({ ...value, segmentWise: e.target.checked })} />
        <span><b>Segment-wise berths (trains).</b> <span className="text-muted">When a passenger gets off, the same berth can be sold for the rest of the route. Berth records are checked against the bookings before it is switched on, and waiting passengers get the newly free berths first. Run the check below before you switch it on.</span></span>
      </label>
      {!disabled && <Button size="sm" variant="outline" loading={busy} onClick={run}>Check berth records</Button>}
      {error && <Alert kind="error">{error}</Alert>}
      {check && (
        <Alert kind={check.conflicts.length ? "warning" : "success"} title="Berth check (nothing was changed)">
          Train runs and classes checked: {check.runs}. Berths held: {check.berths}. {check.outOfDate ? `Records to bring up to date: ${check.outOfDate}. This is done when you switch segment-wise berths on.` : "All records are up to date."}
          {check.conflicts.length > 0 && (
            <ul className="mt-2 list-disc pl-5">
              {check.conflicts.slice(0, 20).map((c) => <li key={`${c.startDate}${c.coach}${c.berth}${c.references.join()}`}>{c.startDate} · {c.classCode} · {c.coach} berth {c.berth}: held twice ({c.references.join(", ")}). Move one passenger in Passenger charts.</li>)}
            </ul>
          )}
        </Alert>
      )}
    </section>
  );
}

/** Smart Fare: automatic train fare increases by days to departure, weekend departures and distance. */
function SmartFareEditor({ value, disabled, onChange }: { value: SmartFareRules; disabled: boolean; onChange: (v: SmartFareRules) => void }) {
  const num = (v: string) => (v.trim() === "" ? 0 : Number(v));
  const tierRow = (
    key: string,
    before: string,
    a: number,
    middle: string,
    pct: number,
    setA: (n: number) => void,
    setPct: (n: number) => void,
    remove: () => void,
  ) => (
    <div key={key} className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted">{before}</span>
      <input aria-label={`${before} value`} type="number" min={0} className="input h-9 w-20" disabled={disabled} value={a} onChange={(e) => setA(num(e.target.value))} />
      <span className="text-muted">{middle} +</span>
      <input aria-label={`${before} ${a} percent`} type="number" min={0} className="input h-9 w-20" disabled={disabled} value={pct} onChange={(e) => setPct(num(e.target.value))} />
      <span className="text-muted">%</span>
      {!disabled && <button type="button" aria-label="Remove tier" className="text-red-700" onClick={remove}><Trash2 className="size-4" /></button>}
    </div>
  );
  return (
    <section className="card space-y-4 p-4 text-sm">
      <div>
        <h3 className="font-semibold">Smart Fare (trains)</h3>
        <p className="mt-1 text-muted">
          Train fares rise automatically as the departure day gets closer, for weekend departures (Fri–Sun) and for long journeys. The increases add up, up to the
          maximum below. Tatkal adds a flat ₹{TATKAL_CHARGE_RUPEES} per passenger on top. Customers see the reason next to the fare.
        </p>
        <label className="mt-2 flex items-center gap-2"><input type="checkbox" disabled={disabled} checked={value.enabled} onChange={(e) => onChange({ ...value, enabled: e.target.checked })} /> Smart Fare is on</label>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-2">
          <h4 className="font-medium">Days before departure</h4>
          {value.advance.map((t, i) =>
            tierRow(`a${i}`, "Within", t.withinDays, "days:", t.pct,
              (n) => onChange({ ...value, advance: value.advance.map((x, j) => (j === i ? { ...x, withinDays: n } : x)) }),
              (n) => onChange({ ...value, advance: value.advance.map((x, j) => (j === i ? { ...x, pct: n } : x)) }),
              () => onChange({ ...value, advance: value.advance.filter((_, j) => j !== i) })),
          )}
          {!disabled && <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => onChange({ ...value, advance: [...value.advance, { withinDays: 0, pct: 0 }] })}>Add tier</Button>}
          <p className="text-xs text-muted">The tier with the fewest days that still covers the journey applies. "Within 0 days" means travel today.</p>
        </div>
        <div className="space-y-2">
          <h4 className="font-medium">Journey distance</h4>
          {value.distance.map((t, i) =>
            tierRow(`d${i}`, "From", t.fromKm, "km:", t.pct,
              (n) => onChange({ ...value, distance: value.distance.map((x, j) => (j === i ? { ...x, fromKm: n } : x)) }),
              (n) => onChange({ ...value, distance: value.distance.map((x, j) => (j === i ? { ...x, pct: n } : x)) }),
              () => onChange({ ...value, distance: value.distance.filter((_, j) => j !== i) })),
          )}
          {!disabled && <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => onChange({ ...value, distance: [...value.distance, { fromKm: 0, pct: 0 }] })}>Add tier</Button>}
          <p className="text-xs text-muted">The highest tier the journey reaches applies.</p>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <TextInput label="Weekend departure (+%)" type="number" disabled={disabled} value={String(value.weekendPct)} onChange={(e) => onChange({ ...value, weekendPct: num(e.target.value) })} />
        <TextInput label="Maximum total increase (%)" type="number" disabled={disabled} value={String(value.maxPct)} onChange={(e) => onChange({ ...value, maxPct: num(e.target.value) })} />
      </div>
    </section>
  );
}

function DemoCatalog() {
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    const real = await adminApi<{ from: number | null; tickets: number }>("getRealTimetable").catch(() => null);
    setBusy(false);
    const change =
      real && real.from === null
        ? `New timings start now: every train leaving from this moment runs on real track distances. ${real.tickets} booked ticket${real.tickets === 1 ? "" : "s"} will move to the new times (same coach, berth and fare), and those passengers get a notice and their updated e-ticket by email.\n\n`
        : "";
    if (prompt(change + 'This adds the Surya Travels timetable (trains, buses, service lines, routes), default FAQs and launch coupons, starting service tomorrow unless SERVICE_START_DATE is set. Existing documents are kept; the stop times, fares and last day of service of timetable trains that no admin has edited are brought up to date.\n\nTickets on trains that no longer run on their journey date (after a timetable change) are cancelled with a full refund and the passengers are emailed.\n\nType LOAD_TIMETABLE to continue.') !== "LOAD_TIMETABLE") return;
    setBusy(true); setMsg(null);
    try {
      const r = await adminApi<{ inserted: Record<string, number>; withdrawn?: { cancelled: number; refundedPaise: number; failed: string[] }; retimed?: { moved: number; emailed: number } }>("seedDemoCatalog", { confirm: "LOAD_TIMETABLE" });
      const w = r.withdrawn;
      setMsg({
        kind: w?.failed.length ? "error" : "success",
        text:
          `Done: ${Object.entries(r.inserted).map(([k, v]) => `${v} ${k}`).join(", ")}.` +
          (w ? ` Tickets on withdrawn trains: ${w.cancelled} cancelled with a full refund of ₹${(w.refundedPaise / 100).toLocaleString("en-IN")} in all.` : "") +
          (r.retimed?.moved ? ` ${r.retimed.moved} tickets moved to the new timings, ${r.retimed.emailed} updated e-tickets emailed.` : "") +
          (w?.failed.length ? ` Could not cancel: ${w.failed.join("; ")}` : ""),
      });
    } catch (e) { setMsg({ kind: "error", text: errorMessage(e) }); } finally { setBusy(false); }
  };
  return (
    <section className="card p-4 text-sm">
      <h2 className="flex items-center gap-2 font-semibold"><Database className="size-4" /> Surya timetable catalogue</h2>
      <p className="mt-1 text-muted">Loads the Surya Travels train and bus timetable with empty seat inventory. It inserts missing trains, buses and routes, and updates the stop times, fares and last day of service of timetable trains no admin has edited (admin-edited trains are never touched). Tickets on trains that no longer run on their date are cancelled with a full refund. It can be disabled on the server with <code>ALLOW_DEMO_SEED=false</code>.</p>
      {msg && <Alert kind={msg.kind} className="mt-3">{msg.text}</Alert>}
      <Button className="mt-3" variant="outline" loading={busy} onClick={run}>Load Surya timetable</Button>
    </section>
  );
}
