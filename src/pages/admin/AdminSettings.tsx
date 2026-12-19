import { useEffect, useState } from "react";
import { Database, Plus, Trash2 } from "lucide-react";
import { Alert, Button, PageHeader, Spinner, TextInput } from "@/components/common/ui";
import { useAuth } from "@/contexts/AuthContext";
import { adminApi, errorMessage } from "@/services/api";
import { TRAIN_CLASSES, type CancellationRules, type CancellationSlab, type FeeSettings } from "@shared";

interface Ops { fees: FeeSettings; cancellation: CancellationRules }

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
      await adminApi("updateOperationsSettings", s);
      setMsg({ kind: "success", text: "Operational settings saved. They apply to new quotes and bookings within a minute." });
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
          {isSuper && <Button loading={busy} onClick={save}>Save settings</Button>}
        </>
      )}
      {isSuper && <DemoCatalog />}
    </div>
  );
}

function DemoCatalog() {
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (prompt('This adds the Surya Travels timetable (trains, buses, service lines, routes), default FAQs and sample coupons, starting service tomorrow unless SERVICE_START_DATE is set. Existing documents are never overwritten.\n\nType LOAD_DEMO_INVENTORY to continue.') !== "LOAD_DEMO_INVENTORY") return;
    setBusy(true); setMsg(null);
    try {
      const r = await adminApi<{ inserted: Record<string, number> }>("seedDemoCatalog", { confirm: "LOAD_DEMO_INVENTORY" });
      setMsg({ kind: "success", text: `Inserted: ${Object.entries(r.inserted).map(([k, v]) => `${v} ${k}`).join(", ")}.` });
    } catch (e) { setMsg({ kind: "error", text: errorMessage(e) }); } finally { setBusy(false); }
  };
  return (
    <section className="card p-4 text-sm">
      <h2 className="flex items-center gap-2 font-semibold"><Database className="size-4" /> Surya timetable catalogue</h2>
      <p className="mt-1 text-muted">Loads the Surya Travels train and bus timetable with empty seat inventory. It only inserts missing documents and can be disabled on the server with <code>ALLOW_DEMO_SEED=false</code>.</p>
      {msg && <Alert kind={msg.kind} className="mt-3">{msg.text}</Alert>}
      <Button className="mt-3" variant="outline" loading={busy} onClick={run}>Load Surya timetable</Button>
    </section>
  );
}
