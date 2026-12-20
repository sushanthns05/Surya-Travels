import { useEffect, useState } from "react";
import { Download, RefreshCw, Save, Zap } from "lucide-react";
import { Alert, Badge, Button, PageHeader, Spinner, TextInput } from "@/components/common/ui";
import { adminApi, errorMessage, publicApi } from "@/services/api";
import { useAuth } from "@/contexts/AuthContext";
import { downloadText } from "@/utils/bookingText";
import { useCanEdit } from "./AdminApp";
import { AdminSection, TableWrap } from "./adminCommon";
import { addDays, DEFAULT_TATKAL_SETTINGS, formatINR, TATKAL_STATUS_TEXT, todayIST, TRAIN_CLASSES, type TatkalSettings, type TatkalStatus, type TrainClass } from "@shared";

const ist = (ms: number | null | undefined) =>
  ms ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(ms) : "—";

interface MonitorRow { bookingId: string; reference: string; mode: string; service: string; journeyDate: string; classCode: string | null; seats: string; passengers: number; status: string; paymentStatus: string; totalPaise: number; createdAtMs: number; expiresAt: number | null; waitlisted: number }
interface Monitor {
  bookings: MonitorRow[];
  holds: { holdId: string; busId: string; date: string; seatIds: string[]; state: string; expiresAt: number }[];
  failures: { type: string; reason?: string; mode: string; entityId?: string; trainNumber?: string; date?: string; startDate?: string; at: number; classCode?: string }[];
  releases: { entityId?: string; trainNumber?: string; startDate?: string; classCode?: string; berths?: number; at: number }[];
}
interface Analytics { totalBookings: number; confirmedBookings: number; seatsAllocated: number; seatsSold: number; expiredReservations: number; paymentFailures: number; waitlisted: number; trainTatkalQuota: number; trainTatkalBooked: number; trainTatkalFree: number; allocationFailures: number; conversionRate: number; revenuePaise: number }
type TrainInv = { mode: "train"; classes: { classCode: TrainClass; classCapacity: number; general: { quota: number; booked: number; rac: number; wl: number; blocked: number }; tatkal: { quota: number; booked: number; wl: number; released: boolean; opensAtEpoch: number; closesAtEpoch: number | null } | null }[] };
type BusInv = { mode: "bus"; tatkal: { status: TatkalStatus; opensAtEpoch: number; closesAtEpoch: number; total: number; free: number; held: number; booked: number }; seats: { seatId: string; state: string }[] };

export function AdminTatkal() {
  const canEdit = useCanEdit();
  const { role } = useAuth();
  const [from, setFrom] = useState(todayIST());
  const [to, setTo] = useState(addDays(todayIST(), 7));
  const [monitor, setMonitor] = useState<Monitor | null>(null);
  const [stats, setStats] = useState<Analytics | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    setErr(null);
    try {
      const [m, a] = await Promise.all([adminApi<Monitor>("tatkalMonitor", { from, to }), adminApi<Analytics>("tatkalAnalytics", { from, to })]);
      setMonitor(m);
      setStats(a);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 30_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to]);

  const exportCsv = () => {
    if (!monitor) return;
    const head = ["Reference", "Mode", "Service", "Journey date", "Class", "Seats/berths", "Passengers", "Waitlisted", "Status", "Payment", "Total (INR)", "Created (IST)"];
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = monitor.bookings.map((b) => [b.reference, b.mode, b.service, b.journeyDate, b.classCode ?? "", b.seats, b.passengers, b.waitlisted, b.status, b.paymentStatus, (b.totalPaise / 100).toFixed(2), ist(b.createdAtMs)].map(esc).join(","));
    downloadText(`tatkal-bookings-${from}-to-${to}.csv`, [head.map(esc).join(","), ...lines].join("\n"));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tatkal"
        subtitle="Quota, opening times and charges for train and bus Tatkal; live bookings, holds and allocation results."
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <TextInput label="Journeys from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <TextInput label="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            <Button variant="outline" onClick={() => void load()} loading={loading} icon={<RefreshCw className="size-4" />}>Refresh</Button>
            <Button variant="outline" onClick={exportCsv} disabled={!monitor?.bookings.length} icon={<Download className="size-4" />}>Export CSV</Button>
          </div>
        }
      />
      {err && <Alert kind="error">{err}</Alert>}

      {stats && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
          {[
            ["Tatkal bookings", stats.totalBookings],
            ["Confirmed", stats.confirmedBookings],
            ["Seats allocated", stats.seatsAllocated],
            ["Seats sold", stats.seatsSold],
            ["Train Tatkal berths free", `${stats.trainTatkalFree} / ${stats.trainTatkalQuota}`],
            ["Waitlisted", stats.waitlisted],
            ["Expired reservations", stats.expiredReservations],
            ["Payment failures", stats.paymentFailures],
            ["Allocation failures", stats.allocationFailures],
            ["Conversion", `${stats.conversionRate}%`],
            ["Tatkal revenue", formatINR(stats.revenuePaise)],
          ].map(([label, value]) => (
            <div key={label as string} className="card p-3">
              <p className="text-xs text-muted">{label}</p>
              <p className="text-lg font-bold">{value}</p>
            </div>
          ))}
        </div>
      )}

      <RulesEditor canEdit={role === "super_admin"} />
      <RunInventory canEdit={canEdit} />

      <AdminSection title={`Tatkal bookings (${monitor?.bookings.length ?? 0})`}>
        {!monitor ? (
          <Spinner label="Loading" className="py-8" />
        ) : monitor.bookings.length === 0 ? (
          <p className="text-sm text-muted">No Tatkal bookings for journeys in this range yet.</p>
        ) : (
          <TableWrap>
            <table className="table-base">
              <thead><tr><th>Reference</th><th>Service</th><th>Journey</th><th>Seats / berths</th><th>Status</th><th>Payment</th><th>Pay by</th><th className="text-right">Total</th></tr></thead>
              <tbody>
                {monitor.bookings.slice(0, 300).map((b) => (
                  <tr key={b.bookingId}>
                    <td className="font-mono text-xs">{b.reference}</td>
                    <td>{b.service}{b.classCode ? ` · ${b.classCode}` : ""}</td>
                    <td>{b.journeyDate}</td>
                    <td className="text-xs">{b.seats}{b.waitlisted ? <Badge tone="amber" className="ml-1">{b.waitlisted} WL</Badge> : null}</td>
                    <td><Badge tone={b.status === "CONFIRMED" ? "green" : b.status === "PENDING_PAYMENT" ? "amber" : "red"}>{b.status.replace("_", " ")}</Badge></td>
                    <td className="text-xs">{b.paymentStatus}</td>
                    <td className="text-xs">{b.expiresAt ? ist(b.expiresAt) : "—"}</td>
                    <td className="text-right">{formatINR(b.totalPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </AdminSection>

      <div className="grid gap-6 lg:grid-cols-2">
        <AdminSection title={`Bus Tatkal seat holds (${monitor?.holds.length ?? 0})`}>
          {monitor?.holds.length ? (
            <TableWrap>
              <table className="table-base">
                <thead><tr><th>Bus</th><th>Date</th><th>Seats</th><th>State</th><th>Expires</th></tr></thead>
                <tbody>
                  {monitor.holds.slice(0, 200).map((h) => (
                    <tr key={h.holdId}><td className="font-mono text-xs">{h.busId}</td><td>{h.date}</td><td>{h.seatIds.join(", ")}</td><td><Badge tone={h.state === "HELD" ? "amber" : h.state === "CONVERTED" ? "green" : "neutral"}>{h.state}</Badge></td><td className="text-xs">{ist(h.expiresAt)}</td></tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          ) : <p className="text-sm text-muted">No bus Tatkal holds in this range.</p>}
        </AdminSection>
        <AdminSection title={`Allocation failures, last 7 days (${monitor?.failures.length ?? 0})`}>
          {monitor?.failures.length ? (
            <TableWrap>
              <table className="table-base">
                <thead><tr><th>When</th><th>Service</th><th>Reason</th></tr></thead>
                <tbody>
                  {monitor.failures.slice(0, 200).map((f, i) => (
                    <tr key={i}><td className="text-xs">{ist(f.at)}</td><td className="text-xs">{f.mode} {f.trainNumber ?? f.entityId} {f.classCode ?? ""} {f.date ?? f.startDate}</td><td className="text-xs">{f.reason}</td></tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          ) : <p className="text-sm text-muted">No failed Tatkal requests.</p>}
          {monitor && monitor.releases.length > 0 && (
            <div className="mt-4">
              <h3 className="mb-2 text-sm font-semibold">Unsold Tatkal released to General</h3>
              <ul className="space-y-1 text-xs">
                {monitor.releases.slice(0, 50).map((r, i) => <li key={i}>{ist(r.at)} · {r.trainNumber ?? r.entityId} {r.classCode} {r.startDate} · {r.berths ?? 0} berths</li>)}
              </ul>
            </div>
          )}
        </AdminSection>
      </div>
    </div>
  );
}

function num(v: string, fallback: number) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** Network-wide Tatkal rules. Only a super admin can change them; the server checks every value again. */
function RulesEditor({ canEdit }: { canEdit: boolean }) {
  const [s, setS] = useState<TatkalSettings | null>(null);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    adminApi<TatkalSettings>("getTatkalSettings").then(setS).catch((e) => setMsg({ kind: "error", text: errorMessage(e) }));
  }, []);
  if (!s) return <AdminSection title="Tatkal rules">{msg ? <Alert kind="error">{msg.text}</Alert> : <Spinner label="Loading" className="py-6" />}</AdminSection>;
  const t = s.train;
  const b = s.bus;
  const setT = (p: Partial<TatkalSettings["train"]>) => setS({ ...s, train: { ...t, ...p } });
  const setB = (p: Partial<TatkalSettings["bus"]>) => setS({ ...s, bus: { ...b, ...p } });
  const save = async () => {
    setSaving(true);
    setMsg(null);
    try {
      await adminApi("updateTatkalSettings", s);
      setMsg({ kind: "success", text: "Tatkal rules saved. New searches and bookings use them now; runs already sold keep their berths." });
    } catch (e) {
      setMsg({ kind: "error", text: errorMessage(e) });
    } finally {
      setSaving(false);
    }
  };
  const field = (label: string, value: string | number, onChange: (v: string) => void, type = "number", hint?: string) => (
    <TextInput label={label} type={type} value={String(value)} disabled={!canEdit} onChange={(e) => onChange(e.target.value)} hint={hint} />
  );
  return (
    <AdminSection
      title="Tatkal rules"
      actions={canEdit ? <Button onClick={save} loading={saving} icon={<Save className="size-4" />}>Save rules</Button> : <span className="text-xs text-muted">Only a super admin can change these.</span>}
    >
      {msg && <Alert kind={msg.kind} className="mb-4">{msg.text}</Alert>}
      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <h3 className="mb-2 flex items-center gap-2 font-semibold"><Zap className="size-4" /> Trains</h3>
          <label className="mb-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={t.enabled} disabled={!canEdit} onChange={(e) => setT({ enabled: e.target.checked })} /> Tatkal on for trains</label>
          <div className="grid grid-cols-2 gap-3">
            {field("Tatkal share of each class (%)", t.quotaPercent, (v) => setT({ quotaPercent: num(v, t.quotaPercent) }))}
            {field("Tatkal charge per passenger (₹)", t.chargeRupees, (v) => setT({ chargeRupees: num(v, t.chargeRupees) }))}
            {field("Opens days before start", t.opensDaysBefore, (v) => setT({ opensDaysBefore: num(v, t.opensDaysBefore) }))}
            {field("Closes hours before departure", t.closeHoursBefore, (v) => setT({ closeHoursBefore: num(v, t.closeHoursBefore) }), "number", "Must be more than 4 h (chart time). Unsold Tatkal then goes to General.")}
            {field("AC classes open at (IST)", t.acOpenTime, (v) => setT({ acOpenTime: v }), "time")}
            {field("SL / 2S open at (IST)", t.nonAcOpenTime, (v) => setT({ nonAcOpenTime: v }), "time")}
            {field("Max passengers per booking", t.maxPassengers, (v) => setT({ maxPassengers: num(v, t.maxPassengers) }))}
            {field("Minutes to pay", t.holdMinutes, (v) => setT({ holdMinutes: num(v, t.holdMinutes) }))}
            {field("Tatkal waitlist limit per class", t.waitlistLimit, (v) => setT({ waitlistLimit: num(v, t.waitlistLimit) }), "number", "0 = no Tatkal waitlist (sold out when full).")}
          </div>
          <p className="mb-1 mt-3 text-sm font-medium">Classes with Tatkal</p>
          <div className="flex flex-wrap gap-2">
            {TRAIN_CLASSES.filter((c) => c !== "1A").map((c) => (
              <label key={c} className="flex items-center gap-1 text-sm">
                <input type="checkbox" disabled={!canEdit} checked={t.classes.includes(c)} onChange={(e) => setT({ classes: e.target.checked ? [...t.classes, c] : t.classes.filter((x) => x !== c) })} /> {c}
              </label>
            ))}
          </div>
        </div>
        <div>
          <h3 className="mb-2 flex items-center gap-2 font-semibold"><Zap className="size-4" /> Buses</h3>
          <label className="mb-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={b.enabled} disabled={!canEdit} onChange={(e) => setB({ enabled: e.target.checked })} /> Tatkal on for buses</label>
          <div className="grid grid-cols-2 gap-3">
            {field("Tatkal share of seats (%)", b.quotaPercent, (v) => setB({ quotaPercent: num(v, b.quotaPercent) }), "number", "Rear seats, never ladies' seats, unless a bus lists its own.")}
            {field("Tatkal charge per seat (₹)", b.chargeRupees, (v) => setB({ chargeRupees: num(v, b.chargeRupees) }))}
            {field("Opens days before", b.opensDaysBefore, (v) => setB({ opensDaysBefore: num(v, b.opensDaysBefore) }))}
            {field("Opens at (IST)", b.openTime, (v) => setB({ openTime: v }), "time")}
            {field("Closes hours before departure", b.closeHoursBefore, (v) => setB({ closeHoursBefore: num(v, b.closeHoursBefore) }), "number", "Unsold Tatkal seats then become General seats.")}
            {field("Max seats per booking", b.maxSeats, (v) => setB({ maxSeats: num(v, b.maxSeats) }))}
            {field("Minutes to pay", b.holdMinutes, (v) => setB({ holdMinutes: num(v, b.holdMinutes) }))}
          </div>
          {canEdit && <Button variant="ghost" size="sm" className="mt-3" onClick={() => setS(DEFAULT_TATKAL_SETTINGS)}>Reset to Surya defaults</Button>}
        </div>
      </div>
    </AdminSection>
  );
}

/** One train run or bus trip: Tatkal vs General, and (trains) moving berths between them. */
function RunInventory({ canEdit }: { canEdit: boolean }) {
  const [mode, setMode] = useState<"train" | "bus">("train");
  const [id, setId] = useState("");
  const [date, setDate] = useState(addDays(todayIST(), 1));
  const [inv, setInv] = useState<TrainInv | BusInv | null>(null);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<{ cls: TrainClass; tatkal: string; reason: string } | null>(null);

  const lookup = async () => {
    setMsg(null);
    setBusy(true);
    try {
      let entity = id.trim();
      if (mode === "train" && /^\d{4,5}$/.test(entity)) {
        const found = await publicApi<{ trains: { id?: string; trainId?: string; number: string }[] }>("findTrains", { q: entity }).catch(() => null);
        const hit = found?.trains.find((x) => x.number === entity);
        entity = hit?.trainId ?? hit?.id ?? entity;
      }
      setInv(await adminApi<TrainInv | BusInv>("tatkalInventory", { mode, id: entity, date }));
      setId(entity);
    } catch (e) {
      setInv(null);
      setMsg({ kind: "error", text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  const saveQuota = async () => {
    if (!edit) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await adminApi<{ after: { general: number; tatkal: number } }>("setTatkalRunQuota", { trainId: id, startDate: date, classCode: edit.cls, tatkal: Number(edit.tatkal), reason: edit.reason });
      setMsg({ kind: "success", text: `${edit.cls}: General ${r.after.general}, Tatkal ${r.after.tatkal}.` });
      setEdit(null);
      await lookup();
    } catch (e) {
      setMsg({ kind: "error", text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminSection title="Quota for one run">
      <div className="flex flex-wrap items-end gap-2">
        <div role="radiogroup" aria-label="Transport" className="inline-flex rounded-lg border border-line bg-white p-1">
          {(["train", "bus"] as const).map((m) => (
            <button key={m} role="radio" aria-checked={mode === m} onClick={() => { setMode(m); setInv(null); }} className={mode === m ? "rounded-md bg-navy-900 px-3 py-1 text-sm font-semibold text-white" : "rounded-md px-3 py-1 text-sm font-semibold text-muted"}>{m === "train" ? "Train" : "Bus"}</button>
          ))}
        </div>
        <TextInput label={mode === "train" ? "Train number or ID" : "Bus ID"} value={id} onChange={(e) => setId(e.target.value)} />
        <TextInput label={mode === "train" ? "Start date (from origin)" : "Journey date"} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <Button onClick={lookup} loading={busy} disabled={!id.trim()}>Show</Button>
      </div>
      {msg && <Alert kind={msg.kind} className="mt-3">{msg.text}</Alert>}
      {inv?.mode === "train" && (
        <TableWrap>
          <table className="table-base mt-3">
            <thead><tr><th>Class</th><th>Berths</th><th>General (booked / quota)</th><th>RAC / WL</th><th>Tatkal (booked / quota)</th><th>TQ WL</th><th>Opens</th><th>Closes</th><th /></tr></thead>
            <tbody>
              {inv.classes.map((c) => (
                <tr key={c.classCode}>
                  <td className="font-semibold">{c.classCode}</td>
                  <td>{c.classCapacity}</td>
                  <td>{c.general.booked} / {c.general.quota}{c.general.blocked ? ` (${c.general.blocked} blocked)` : ""}</td>
                  <td>{c.general.rac} / {c.general.wl}</td>
                  <td>{c.tatkal ? `${c.tatkal.booked} / ${c.tatkal.quota}` : "No Tatkal"}{c.tatkal?.released && <Badge className="ml-1">Released</Badge>}</td>
                  <td>{c.tatkal?.wl ?? "—"}</td>
                  <td className="text-xs">{c.tatkal ? ist(c.tatkal.opensAtEpoch) : "—"}</td>
                  <td className="text-xs">{c.tatkal ? ist(c.tatkal.closesAtEpoch) : "—"}</td>
                  <td>{canEdit && c.tatkal && !c.tatkal.released && <Button size="sm" variant="outline" onClick={() => setEdit({ cls: c.classCode, tatkal: String(c.tatkal!.quota), reason: "" })}>Change</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {edit && (
        <div className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-line p-3">
          <TextInput label={`${edit.cls} Tatkal berths`} type="number" value={edit.tatkal} onChange={(e) => setEdit({ ...edit, tatkal: e.target.value })} />
          <TextInput label="Reason (kept in the audit log)" value={edit.reason} onChange={(e) => setEdit({ ...edit, reason: e.target.value })} />
          <Button onClick={saveQuota} loading={busy} disabled={edit.reason.trim().length < 3}>Save</Button>
          <Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button>
          <p className="w-full text-xs text-muted">Only free berths move between General and Tatkal; booked berths and waiting passengers are never touched.</p>
        </div>
      )}
      {inv?.mode === "bus" && (
        <div className="mt-3 text-sm">
          <p>
            <b>{TATKAL_STATUS_TEXT[inv.tatkal.status]}</b> · {inv.tatkal.free} free, {inv.tatkal.held} held, {inv.tatkal.booked} booked of {inv.tatkal.total} · opens {ist(inv.tatkal.opensAtEpoch)} · closes {ist(inv.tatkal.closesAtEpoch)}
          </p>
          <div className="mt-2 flex flex-wrap gap-1">
            {inv.seats.map((s) => <Badge key={s.seatId} tone={s.state === "BOOKED" ? "green" : s.state === "HELD" ? "amber" : "neutral"}>{s.seatId} · {s.state}</Badge>)}
          </div>
          <p className="mt-2 text-xs text-muted">To choose which seats are Tatkal on a bus, or change its share or charge, edit the bus under Buses & operators.</p>
        </div>
      )}
    </AdminSection>
  );
}
