import { useMemo, useState } from "react";
import { collection, orderBy, query } from "@/services/store";
import clsx from "clsx";
import { ArrowDown, ArrowUp, GripVertical, Plus, Pencil, Power, Trash2, Search, TrainTrack } from "lucide-react";
import { Alert, Badge, Button, DemoBadge, Modal, PageHeader, Spinner, StatusBadge, TextInput } from "@/components/common/ui";
import { db } from "@/services/store";
import { adminApi, ApiError, errorMessage } from "@/services/api";
import { TRAIN_CLASSES, TRAIN_CLASS_NAMES, formatDateIST, lastRunOver, runningDaysLabel, type Train, type TrainClass, type TrainStop } from "@shared";
import { useCanEdit } from "./AdminApp";
import { FasterTimetableCard } from "@/components/admin/FasterTimetableCard";
import { CoachOrderEditor } from "@/components/admin/CoachOrderEditor";
import { StationInput, moveItem, useRowDrag } from "@/components/admin/StopsPicker";
import { AdminSection, DayPicker, FieldErrors, TableWrap, usePagedQuery } from "./adminCommon";

export function AdminTrains() {
  const canEdit = useCanEdit();
  const list = usePagedQuery<Train>(() => query(collection(db, "trains"), orderBy("number")), [], 1000);
  const [editing, setEditing] = useState<Train | "new" | null>(null);
  const [coaches, setCoaches] = useState<Train | null>(null);
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const rows = useMemo(() => list.items.filter((t) => !lastRunOver(t, Date.now())).filter((t) => !q || `${t.number} ${t.name} ${t.stationCodes?.join(" ")}`.toLowerCase().includes(q.toLowerCase())), [list.items, q]);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    try {
      await fn();
      setMsg({ kind: "success", text: ok });
      await list.reload();
    } catch (e) {
      setMsg({ kind: "error", text: errorMessage(e) });
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Trains" subtitle="Trains, stops, running days, classes, fares and per-journey capacity." actions={canEdit && <Button icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>Add train</Button>} />
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <FasterTimetableCard />
      <AdminSection
        title={`${rows.length} trains`}
        actions={<div className="relative"><Search className="absolute left-2.5 top-2.5 size-4 text-muted" /><input className="input h-9 pl-8" placeholder="Search number, name, station" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search trains" /></div>}
      >
        {list.loading ? <Spinner /> : list.error ? <div className="p-4"><Alert kind="error">{list.error}</Alert></div> : (
          <TableWrap>
            <table className="table-base min-w-[56rem]">
              <thead><tr><th>Number</th><th>Name</th><th>Route</th><th>Runs</th><th>Classes</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id}>
                    <td className="font-mono font-semibold">{t.number}</td>
                    <td>{t.name} {t.isDemo && <DemoBadge />}</td>
                    <td className="text-xs">{t.stops[0]?.code} {t.stops[0]?.departure} → {t.stops.at(-1)?.code} {t.stops.at(-1)?.arrival} <span className="text-muted">({t.stops.length} stops)</span></td>
                    <td className="text-xs">{runningDaysLabel(t.runningDays)}{t.serviceEndDate && <span className="block text-red-700">Last run {formatDateIST(t.serviceEndDate)}</span>}</td>
                    <td className="text-xs">{Object.keys(t.classes).join(", ")}</td>
                    <td><StatusBadge status={t.active ? "AVAILABLE" : "CLOSED"} label={t.active ? "Active" : "Inactive"} /></td>
                    <td className="whitespace-nowrap text-right">
                      {canEdit && (
                        <>
                          <button className="rounded p-1.5 hover:bg-canvas" aria-label={`Edit ${t.number}`} onClick={() => setEditing(t)}><Pencil className="size-4" /></button>
                          <button className="rounded p-1.5 hover:bg-canvas" aria-label={`Coach order of ${t.number}`} title="Coach order" onClick={() => setCoaches(t)}><TrainTrack className="size-4" /></button>
                          <button className="rounded p-1.5 hover:bg-canvas" aria-label={`${t.active ? "Deactivate" : "Activate"} ${t.number}`} onClick={() => act(() => adminApi("setEntityActive", { collection: "trains", id: t.id, active: !t.active }), `Train ${t.number} ${t.active ? "deactivated" : "activated"}.`)}><Power className="size-4" /></button>
                          <button className="rounded p-1.5 text-red-700 hover:bg-red-50" aria-label={`Delete ${t.number}`} onClick={() => confirm(`Delete train ${t.number}? Trains with bookings can only be deactivated.`) && act(() => adminApi("deleteEntity", { collection: "trains", id: t.id }), `Train ${t.number} deleted.`)}><Trash2 className="size-4" /></button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        {list.hasMore && (
          <div className="border-t border-line p-3 text-center">
            <Button variant="outline" size="sm" loading={list.loading} onClick={() => void list.loadMore()}>
              Load more trains
            </Button>
          </div>
        )}
      </AdminSection>
      {coaches && <CoachOrderEditor train={coaches} onClose={() => setCoaches(null)} onSaved={() => { setCoaches(null); setMsg({ kind: "success", text: `Coach order of ${coaches.number} saved.` }); }} />}
      {editing && <TrainEditor initial={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={(n) => { setEditing(null); setMsg({ kind: "success", text: `Train ${n} saved.` }); void list.reload(); }} />}
    </div>
  );
}

type StopRow = { key: number; code: string; arrival: string; departure: string; dayOffset: string; distanceKm: string };
let stopKey = 0;
const blankStop = (dayOffset = "0"): StopRow => ({ key: ++stopKey, code: "", arrival: "", departure: "", dayOffset, distanceKm: "" });
type ClassRow = { enabled: boolean; fareRupees: string; capacity: string };

function TrainEditor({ initial, onClose, onSaved }: { initial: Train | null; onClose: () => void; onSaved: (number: string) => void }) {
  const [number, setNumber] = useState(initial?.number ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [type, setType] = useState(initial?.type ?? "Express");
  const [days, setDays] = useState<number[]>(initial?.runningDays ?? [0, 1, 2, 3, 4, 5, 6]);
  const [active, setActive] = useState(initial?.active ?? true);
  const [stops, setStops] = useState<StopRow[]>(
    (initial?.stops ?? [
      { code: "", arrival: null, departure: "06:00", dayOffset: 0, distanceKm: 0 },
      { code: "", arrival: "12:00", departure: null, dayOffset: 0, distanceKm: 300 },
    ]).map((s: TrainStop) => ({ key: ++stopKey, code: s.code, arrival: s.arrival ?? "", departure: s.departure ?? "", dayOffset: String(s.dayOffset), distanceKm: String(s.distanceKm) })),
  );
  const [classes, setClasses] = useState<Record<TrainClass, ClassRow>>(
    Object.fromEntries(TRAIN_CLASSES.map((c) => [c, { enabled: !!initial?.classes[c], fareRupees: String(initial?.classes[c]?.fareRupees ?? ""), capacity: String(initial?.classes[c]?.capacity ?? "") }])) as Record<TrainClass, ClassRow>,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const setStop = (i: number, patch: Partial<StopRow>) => setStops((s) => s.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const moveStop = (from: number, to: number) => setStops((s) => moveItem(s, from, to));
  const insertStopAfter = (i: number) => setStops((s) => [...s.slice(0, i + 1), blankStop(s[i]?.dayOffset), ...s.slice(i + 1)]);
  const { rowProps, handleProps, dragging, over } = useRowDrag(moveStop);

  const save = async () => {
    setBusy(true);
    setErrors({});
    setError(null);
    const payload = {
      id: initial?.id,
      number,
      name,
      type,
      runningDays: days,
      active,
      routeId: initial?.routeId ?? null,
      stops: stops.map((s, i) => ({
        code: s.code.toUpperCase(),
        arrival: i === 0 ? null : s.arrival || null,
        departure: i === stops.length - 1 ? null : s.departure || null,
        dayOffset: Number(s.dayOffset) || 0,
        distanceKm: Number(s.distanceKm) || 0,
      })),
      classes: Object.fromEntries(
        Object.entries(classes).filter(([, v]) => v.enabled).map(([k, v]) => [k, { fareRupees: Number(v.fareRupees), capacity: Number(v.capacity) }]),
      ),
    };
    try {
      await adminApi("upsertTrain", payload);
      onSaved(number);
    } catch (e) {
      if (e instanceof ApiError) setErrors(e.fields);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open size="xl" onClose={onClose} title={initial ? `Edit train ${initial.number}` : "Add train"} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save train</Button></>}>
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-4">
          <TextInput label="Train number" inputMode="numeric" maxLength={6} value={number} onChange={(e) => setNumber(e.target.value.replace(/\D/g, ""))} error={errors.number} />
          <div className="sm:col-span-2"><TextInput label="Train name" value={name} onChange={(e) => setName(e.target.value)} error={errors.name} /></div>
          <TextInput label="Type" value={type} onChange={(e) => setType(e.target.value)} hint="e.g. Express, Superfast" />
        </div>
        <div>
          <p className="label">Running days</p>
          <DayPicker value={days} onChange={setDays} />
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active (visible in customer search)</label>

        <fieldset>
          <legend className="label">Route and stops (origin first, destination last)</legend>
          <div className="overflow-x-auto">
            <table className="table-base min-w-[40rem]">
              <thead><tr><th><span className="sr-only">Drag</span></th><th>#</th><th>Station</th><th>Arrival</th><th>Departure</th><th>Day +</th><th>Km</th><th /></tr></thead>
              <tbody>
                {stops.map((s, i) => (
                  <tr key={s.key} {...rowProps(i)} className={clsx(dragging === i && "opacity-40", over === i && dragging !== i && "bg-royal-50")}>
                    <td><GripVertical {...handleProps(i)} /></td>
                    <td>{i + 1}</td>
                    <td><StationInput ariaLabel={`Stop ${i + 1} station`} value={s.code} onChange={(code) => setStop(i, { code })} /></td>
                    <td><input aria-label={`Stop ${i + 1} arrival`} type="time" className="input h-9" disabled={i === 0} value={s.arrival} onChange={(e) => setStop(i, { arrival: e.target.value })} /></td>
                    <td><input aria-label={`Stop ${i + 1} departure`} type="time" className="input h-9" disabled={i === stops.length - 1} value={s.departure} onChange={(e) => setStop(i, { departure: e.target.value })} /></td>
                    <td><input aria-label={`Stop ${i + 1} day offset`} type="number" min={0} max={4} className="input h-9 w-16" value={s.dayOffset} onChange={(e) => setStop(i, { dayOffset: e.target.value })} /></td>
                    <td><input aria-label={`Stop ${i + 1} distance`} type="number" min={0} className="input h-9 w-20" value={s.distanceKm} onChange={(e) => setStop(i, { distanceKm: e.target.value })} /></td>
                    <td>
                      <div className="flex items-center gap-0.5">
                        <button type="button" className="rounded p-1 text-muted hover:text-ink disabled:opacity-30" aria-label={`Move stop ${i + 1} up`} disabled={i === 0} onClick={() => moveStop(i, i - 1)}><ArrowUp className="size-4" /></button>
                        <button type="button" className="rounded p-1 text-muted hover:text-ink disabled:opacity-30" aria-label={`Move stop ${i + 1} down`} disabled={i === stops.length - 1} onClick={() => moveStop(i, i + 1)}><ArrowDown className="size-4" /></button>
                        <button type="button" className="rounded p-1 text-royal-700 hover:bg-royal-50 disabled:opacity-30" aria-label={`Insert a stop after stop ${i + 1}`} title="Insert a stop after this one" disabled={i === stops.length - 1} onClick={() => insertStopAfter(i)}><Plus className="size-4" /></button>
                        {stops.length > 2 && <button type="button" className="rounded p-1 text-red-700" aria-label={`Remove stop ${i + 1}`} onClick={() => setStops((x) => x.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button size="sm" variant="ghost" className="mt-2" icon={<Plus className="size-4" />} onClick={() => setStops((s) => [...s.slice(0, -1), blankStop(s.at(-2)?.dayOffset), s[s.length - 1]!])}>Add stop before destination</Button>
          <p className="mt-1 text-xs text-muted">Drag a row, or use the arrows, to reorder. + inserts a new stop straight after that row.</p>
        </fieldset>

        <fieldset>
          <legend className="label">Classes, full-route base fare (₹) and capacity per journey</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {TRAIN_CLASSES.map((c) => (
              <div key={c} className="flex items-center gap-2 rounded-lg border border-line p-2">
                <label className="flex w-40 items-center gap-2 text-sm"><input type="checkbox" checked={classes[c].enabled} onChange={(e) => setClasses((x) => ({ ...x, [c]: { ...x[c], enabled: e.target.checked } }))} /><Badge>{c}</Badge><span className="truncate text-xs text-muted">{TRAIN_CLASS_NAMES[c]}</span></label>
                <input aria-label={`${c} fare`} type="number" placeholder="Fare ₹" className="input h-9 w-24" disabled={!classes[c].enabled} value={classes[c].fareRupees} onChange={(e) => setClasses((x) => ({ ...x, [c]: { ...x[c], fareRupees: e.target.value } }))} />
                <input aria-label={`${c} capacity`} type="number" placeholder="Seats" className="input h-9 w-20" disabled={!classes[c].enabled} value={classes[c].capacity} onChange={(e) => setClasses((x) => ({ ...x, [c]: { ...x[c], capacity: e.target.value } }))} />
              </div>
            ))}
          </div>
        </fieldset>
        <FieldErrors fields={Object.fromEntries(Object.entries(errors).filter(([k]) => !["number", "name"].includes(k)))} />
        {error && <Alert kind="error">{error}</Alert>}
      </div>
    </Modal>
  );
}
