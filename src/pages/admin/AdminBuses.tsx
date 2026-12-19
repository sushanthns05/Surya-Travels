import { useMemo, useState } from "react";
import { collection, orderBy, query } from "firebase/firestore";
import { Pencil, Plus, Power, Search, Trash2 } from "lucide-react";
import { Alert, Button, DemoBadge, Modal, PageHeader, SelectInput, Spinner, StatusBadge, TextInput, Tabs } from "@/components/common/ui";
import { db } from "@/firebase/config";
import { adminApi, ApiError, errorMessage } from "@/services/api";
import { CITIES, getCity, listLayouts, runningDaysLabel, formatDuration, type Bus, type BusPoint } from "@shared";
import { useCanEdit } from "./AdminApp";
import { AdminSection, DayPicker, FieldErrors, TableWrap, usePagedQuery } from "./adminCommon";

interface Operator { id: string; name: string; contactEmail?: string; contactPhone?: string; active: boolean; isDemo?: boolean }

export function AdminBuses() {
  const [tab, setTab] = useState<"buses" | "operators">("buses");
  return (
    <div className="space-y-4">
      <PageHeader title="Buses & operators" subtitle="Fleet, routes, timings, boarding and dropping points, seat layouts and fares." />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: "buses", label: "Buses" }, { value: "operators", label: "Operators" }]} />
      {tab === "buses" ? <BusesTab /> : <OperatorsTab />}
    </div>
  );
}

function useOperators() {
  return usePagedQuery<Operator>(() => query(collection(db, "operators"), orderBy("name")), [], 200);
}

function BusesTab() {
  const canEdit = useCanEdit();
  const list = usePagedQuery<Bus>(() => query(collection(db, "buses"), orderBy("fleetNo")), [], 1000);
  const operators = useOperators();
  const [editing, setEditing] = useState<Bus | "new" | null>(null);
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const rows = useMemo(() => list.items.filter((b) => !q || `${b.fleetNo} ${b.name} ${b.operatorName} ${b.fromCityId} ${b.toCityId}`.toLowerCase().includes(q.toLowerCase())), [list.items, q]);
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    try { await fn(); setMsg({ kind: "success", text: ok }); await list.reload(); } catch (e) { setMsg({ kind: "error", text: errorMessage(e) }); }
  };
  return (
    <>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <AdminSection
        title={`${rows.length} buses`}
        actions={<>
          <div className="relative"><Search className="absolute left-2.5 top-2.5 size-4 text-muted" /><input className="input h-9 pl-8" placeholder="Search fleet no, operator, city" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search buses" /></div>
          {canEdit && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setEditing("new")} disabled={!operators.items.length} title={operators.items.length ? undefined : "Add an operator first"}>Add bus</Button>}
        </>}
      >
        {list.loading ? <Spinner /> : list.error ? <div className="p-4"><Alert kind="error">{list.error}</Alert></div> : (
          <TableWrap>
            <table className="table-base min-w-[60rem]">
              <thead><tr><th>Fleet no.</th><th>Operator / service</th><th>Route</th><th>Departs</th><th>Type</th><th>Runs</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
              <tbody>
                {rows.map((b) => (
                  <tr key={b.id}>
                    <td className="font-mono text-xs font-semibold">{b.fleetNo}</td>
                    <td><p className="font-medium">{b.operatorName} {b.isDemo && <DemoBadge />}</p><p className="text-xs text-muted">{b.name}</p></td>
                    <td className="text-xs">{getCity(b.fromCityId)?.name} → {getCity(b.toCityId)?.name}</td>
                    <td className="text-xs">{b.departureTime} · {formatDuration(b.durationMin)}</td>
                    <td className="text-xs">{b.acType === "AC" ? "AC" : "Non-AC"} {b.seatType.replace("_", " ").toLowerCase()}</td>
                    <td className="text-xs">{runningDaysLabel(b.runningDays)}</td>
                    <td><StatusBadge status={b.active ? "AVAILABLE" : "CLOSED"} label={b.active ? "Active" : "Inactive"} /></td>
                    <td className="whitespace-nowrap text-right">
                      {canEdit && <>
                        <button className="rounded p-1.5 hover:bg-canvas" aria-label={`Edit ${b.fleetNo}`} onClick={() => setEditing(b)}><Pencil className="size-4" /></button>
                        <button className="rounded p-1.5 hover:bg-canvas" aria-label={`${b.active ? "Deactivate" : "Activate"} ${b.fleetNo}`} onClick={() => act(() => adminApi("setEntityActive", { collection: "buses", id: b.id, active: !b.active }), `Bus ${b.fleetNo} ${b.active ? "deactivated" : "activated"}.`)}><Power className="size-4" /></button>
                        <button className="rounded p-1.5 text-red-700 hover:bg-red-50" aria-label={`Delete ${b.fleetNo}`} onClick={() => confirm(`Delete bus ${b.fleetNo}? Buses with bookings can only be deactivated.`) && act(() => adminApi("deleteEntity", { collection: "buses", id: b.id }), `Bus ${b.fleetNo} deleted.`)}><Trash2 className="size-4" /></button>
                      </>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </AdminSection>
      {editing && <BusEditor initial={editing === "new" ? null : editing} operators={operators.items} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setMsg({ kind: "success", text: "Bus saved." }); void list.reload(); }} />}
    </>
  );
}

type PointRow = { id: string; name: string; time: string; dayOffset: string; address: string };
const toRows = (p: BusPoint[] | undefined, prefix: string): PointRow[] => (p?.length ? p : [{ id: `${prefix}1`, name: "", time: "", dayOffset: 0 }]).map((x) => ({ id: x.id, name: x.name, time: x.time, dayOffset: String(x.dayOffset ?? 0), address: x.address ?? "" }));
const AMENITIES = ["Water bottle", "Charging point", "Blanket", "Reading light", "CCTV", "GPS tracking", "Emergency contact", "Wi-Fi", "Snacks", "Toilet"];

function PointsEditor({ label, rows, onChange, prefix }: { label: string; rows: PointRow[]; onChange: (r: PointRow[]) => void; prefix: string }) {
  const set = (i: number, patch: Partial<PointRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <fieldset>
      <legend className="label">{label}</legend>
      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[1fr_7rem_4.5rem_2rem] gap-2">
            <input aria-label={`${label} ${i + 1} name`} className="input h-9" placeholder="Point name" value={r.name} onChange={(e) => set(i, { name: e.target.value })} />
            <input aria-label={`${label} ${i + 1} time`} type="time" className="input h-9" value={r.time} onChange={(e) => set(i, { time: e.target.value })} />
            <input aria-label={`${label} ${i + 1} day offset`} type="number" min={0} max={2} className="input h-9" title="Day offset" value={r.dayOffset} onChange={(e) => set(i, { dayOffset: e.target.value })} />
            {rows.length > 1 ? <button aria-label={`Remove ${label} ${i + 1}`} className="text-red-700" onClick={() => onChange(rows.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button> : <span />}
          </div>
        ))}
      </div>
      <Button size="sm" variant="ghost" className="mt-1" icon={<Plus className="size-4" />} onClick={() => onChange([...rows, { id: `${prefix}${Date.now().toString(36).slice(-5)}`, name: "", time: "", dayOffset: "0", address: "" }])}>Add point</Button>
    </fieldset>
  );
}

function BusEditor({ initial, operators, onClose, onSaved }: { initial: Bus | null; operators: Operator[]; onClose: () => void; onSaved: () => void }) {
  const layouts = listLayouts();
  const [f, setF] = useState({
    operatorId: initial?.operatorId ?? operators[0]?.id ?? "",
    fleetNo: initial?.fleetNo ?? "",
    name: initial?.name ?? "",
    acType: initial?.acType ?? "AC",
    seatType: initial?.seatType ?? "SLEEPER",
    layoutKey: initial?.layoutKey ?? layouts[0].key,
    fromCityId: initial?.fromCityId ?? "",
    toCityId: initial?.toCityId ?? "",
    departureTime: initial?.departureTime ?? "21:00",
    durationMin: String(initial?.durationMin ?? 360),
    seater: String(initial?.fares.seater ?? ""),
    sleeper: String(initial?.fares.sleeper ?? ""),
    upper: String(initial?.fares.upper ?? ""),
    ladiesSeats: (initial?.ladiesSeats ?? []).join(", "),
    active: initial?.active ?? true,
  });
  const [days, setDays] = useState(initial?.runningDays ?? [0, 1, 2, 3, 4, 5, 6]);
  const [amenities, setAmenities] = useState<string[]>(initial?.amenities ?? []);
  const [boarding, setBoarding] = useState(toRows(initial?.boardingPoints, "bp"));
  const [dropping, setDropping] = useState(toRows(initial?.droppingPoints, "dp"));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const up = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const layout = layouts.find((l) => l.key === f.layoutKey);
  const num = (v: string) => (v === "" ? undefined : Number(v));
  const pts = (rows: PointRow[]) => rows.map((r) => ({ id: r.id, name: r.name, time: r.time, dayOffset: Number(r.dayOffset) || 0, ...(r.address ? { address: r.address } : {}) }));

  const save = async () => {
    setBusy(true); setErrors({}); setError(null);
    try {
      await adminApi("upsertBus", {
        id: initial?.id,
        operatorId: f.operatorId, fleetNo: f.fleetNo, name: f.name, acType: f.acType, seatType: f.seatType, layoutKey: f.layoutKey,
        fromCityId: f.fromCityId, toCityId: f.toCityId, routeId: initial?.routeId ?? null, departureTime: f.departureTime, durationMin: Number(f.durationMin),
        boardingPoints: pts(boarding), droppingPoints: pts(dropping), amenities, runningDays: days,
        fares: { seater: num(f.seater), sleeper: num(f.sleeper), upper: num(f.upper) },
        ladiesSeats: f.ladiesSeats.split(/[\s,]+/).filter(Boolean),
        active: f.active,
      });
      onSaved();
    } catch (e) {
      if (e instanceof ApiError) setErrors(e.fields);
      setError(errorMessage(e));
    } finally { setBusy(false); }
  };

  const cityOptions = [{ value: "", label: "Select city" }, ...CITIES.map((c) => ({ value: c.id, label: `${c.name}, ${c.state}` }))];
  return (
    <Modal open size="xl" onClose={onClose} title={initial ? `Edit bus ${initial.fleetNo}` : "Add bus"} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save bus</Button></>}>
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-3">
          <SelectInput label="Operator" value={f.operatorId} onChange={(e) => up({ operatorId: e.target.value })} options={operators.map((o) => ({ value: o.id, label: o.name }))} error={errors.operatorId} />
          <TextInput label="Fleet / registration no." value={f.fleetNo} onChange={(e) => up({ fleetNo: e.target.value.toUpperCase() })} error={errors.fleetNo} />
          <TextInput label="Service name" value={f.name} onChange={(e) => up({ name: e.target.value })} error={errors.name} />
          <SelectInput label="From" value={f.fromCityId} onChange={(e) => up({ fromCityId: e.target.value })} options={cityOptions} error={errors.fromCityId} />
          <SelectInput label="To" value={f.toCityId} onChange={(e) => up({ toCityId: e.target.value })} options={cityOptions} error={errors.toCityId} />
          <div className="grid grid-cols-2 gap-2">
            <TextInput label="Departs" type="time" value={f.departureTime} onChange={(e) => up({ departureTime: e.target.value })} error={errors.departureTime} />
            <TextInput label="Duration (min)" type="number" value={f.durationMin} onChange={(e) => up({ durationMin: e.target.value })} error={errors.durationMin} />
          </div>
          <SelectInput label="AC" value={f.acType} onChange={(e) => up({ acType: e.target.value as Bus["acType"] })} options={[{ value: "AC", label: "AC" }, { value: "NON_AC", label: "Non-AC" }]} />
          <SelectInput label="Seat type" value={f.seatType} onChange={(e) => up({ seatType: e.target.value as Bus["seatType"] })} options={[{ value: "SLEEPER", label: "Sleeper" }, { value: "SEATER", label: "Seater" }, { value: "SEMI_SLEEPER", label: "Semi-sleeper" }, { value: "SEATER_SLEEPER", label: "Seater + sleeper" }]} />
          <SelectInput label="Seat layout" value={f.layoutKey} onChange={(e) => up({ layoutKey: e.target.value })} options={layouts.map((l) => ({ value: l.key, label: `${l.name} (${l.seats.length} seats)` }))} error={errors.layoutKey} />
        </div>
        <div className="grid gap-3 sm:grid-cols-4">
          <TextInput label="Seater fare ₹" type="number" value={f.seater} onChange={(e) => up({ seater: e.target.value })} />
          <TextInput label="Lower sleeper fare ₹" type="number" value={f.sleeper} onChange={(e) => up({ sleeper: e.target.value })} />
          <TextInput label="Upper sleeper fare ₹" type="number" value={f.upper} onChange={(e) => up({ upper: e.target.value })} />
          <TextInput label="Ladies seats" value={f.ladiesSeats} onChange={(e) => up({ ladiesSeats: e.target.value })} hint={layout ? `e.g. ${layout.seats[3]?.id}, ${layout.seats[7]?.id}` : undefined} error={errors.ladiesSeats} />
        </div>
        <div><p className="label">Running days</p><DayPicker value={days} onChange={setDays} /></div>
        <div className="grid gap-4 md:grid-cols-2">
          <PointsEditor label="Boarding points" prefix="bp" rows={boarding} onChange={setBoarding} />
          <PointsEditor label="Dropping points" prefix="dp" rows={dropping} onChange={setDropping} />
        </div>
        <fieldset>
          <legend className="label">Amenities</legend>
          <div className="flex flex-wrap gap-2">
            {AMENITIES.map((a) => (
              <label key={a} className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs"><input type="checkbox" checked={amenities.includes(a)} onChange={(e) => setAmenities((x) => (e.target.checked ? [...x, a] : x.filter((y) => y !== a)))} /> {a}</label>
            ))}
          </div>
        </fieldset>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => up({ active: e.target.checked })} /> Active (visible in customer search)</label>
        <FieldErrors fields={Object.fromEntries(Object.entries(errors).filter(([k]) => !["operatorId", "fleetNo", "name", "fromCityId", "toCityId", "departureTime", "durationMin", "layoutKey", "ladiesSeats"].includes(k)))} />
        {error && <Alert kind="error">{error}</Alert>}
      </div>
    </Modal>
  );
}

function OperatorsTab() {
  const canEdit = useCanEdit();
  const list = useOperators();
  const [editing, setEditing] = useState<Operator | "new" | null>(null);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    try { await fn(); setMsg({ kind: "success", text: ok }); await list.reload(); } catch (e) { setMsg({ kind: "error", text: errorMessage(e) }); }
  };
  return (
    <>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <AdminSection title={`${list.items.length} operators`} actions={canEdit && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>Add operator</Button>}>
        {list.loading ? <Spinner /> : (
          <TableWrap>
            <table className="table-base min-w-[40rem]">
              <thead><tr><th>Name</th><th>Contact</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
              <tbody>
                {list.items.map((o) => (
                  <tr key={o.id}>
                    <td className="font-medium">{o.name} {o.isDemo && <DemoBadge />}</td>
                    <td className="text-xs">{o.contactEmail || "—"} {o.contactPhone ? `· ${o.contactPhone}` : ""}</td>
                    <td><StatusBadge status={o.active ? "AVAILABLE" : "CLOSED"} label={o.active ? "Active" : "Inactive"} /></td>
                    <td className="whitespace-nowrap text-right">
                      {canEdit && <>
                        <button className="rounded p-1.5 hover:bg-canvas" aria-label={`Edit ${o.name}`} onClick={() => setEditing(o)}><Pencil className="size-4" /></button>
                        <button className="rounded p-1.5 hover:bg-canvas" aria-label={`${o.active ? "Deactivate" : "Activate"} ${o.name}`} onClick={() => act(() => adminApi("setEntityActive", { collection: "operators", id: o.id, active: !o.active }), "Operator updated.")}><Power className="size-4" /></button>
                        <button className="rounded p-1.5 text-red-700 hover:bg-red-50" aria-label={`Delete ${o.name}`} onClick={() => confirm(`Delete operator ${o.name}?`) && act(() => adminApi("deleteEntity", { collection: "operators", id: o.id }), "Operator deleted.")}><Trash2 className="size-4" /></button>
                      </>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </AdminSection>
      {editing && <OperatorEditor initial={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setMsg({ kind: "success", text: "Operator saved." }); void list.reload(); }} />}
    </>
  );
}

function OperatorEditor({ initial, onClose, onSaved }: { initial: Operator | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: initial?.name ?? "", contactEmail: initial?.contactEmail ?? "", contactPhone: initial?.contactPhone ?? "", active: initial?.active ?? true });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErrors({}); setError(null);
    try { await adminApi("upsertOperator", { id: initial?.id, ...f }); onSaved(); } catch (e) { if (e instanceof ApiError) setErrors(e.fields); setError(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={initial ? "Edit operator" : "Add operator"} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="space-y-3">
        <TextInput label="Operator name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} error={errors.name} />
        <TextInput label="Contact email" type="email" value={f.contactEmail} onChange={(e) => setF({ ...f, contactEmail: e.target.value })} error={errors.contactEmail} />
        <TextInput label="Contact phone" value={f.contactPhone} onChange={(e) => setF({ ...f, contactPhone: e.target.value })} error={errors.contactPhone} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active</label>
        {error && <Alert kind="error">{error}</Alert>}
      </div>
    </Modal>
  );
}
