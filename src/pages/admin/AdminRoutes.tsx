import { useState } from "react";
import { collection, orderBy, query } from "firebase/firestore";
import { Pencil, Plus, Power, Trash2 } from "lucide-react";
import { Alert, Button, DemoBadge, Modal, PageHeader, SelectInput, Spinner, StatusBadge, TextInput } from "@/components/common/ui";
import { db } from "@/firebase/config";
import { adminApi, ApiError, errorMessage } from "@/services/api";
import { formatDuration } from "@shared";
import { useCanEdit } from "./AdminApp";
import { StopsPicker, allKnown, stopLabel } from "@/components/admin/StopsPicker";
import { AdminSection, FieldErrors, TableWrap, usePagedQuery } from "./adminCommon";

interface RouteDoc { id: string; mode: "train" | "bus"; name: string; source: string; destination: string; stops: string[]; distanceKm: number; durationMin: number; active: boolean; isDemo?: boolean }

export function AdminRoutes() {
  const canEdit = useCanEdit();
  const [mode, setMode] = useState<"all" | "train" | "bus">("all");
  const list = usePagedQuery<RouteDoc>(() => query(collection(db, "routes"), orderBy("name")), [], 200);
  const [editing, setEditing] = useState<RouteDoc | "new" | null>(null);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const rows = list.items.filter((r) => mode === "all" || r.mode === mode);
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    try { await fn(); setMsg({ kind: "success", text: ok }); await list.reload(); } catch (e) { setMsg({ kind: "error", text: errorMessage(e) }); }
  };
  return (
    <div className="space-y-4">
      <PageHeader title="Routes" subtitle="Railway and bus corridors with intermediate stops, distance and typical journey time. Trains and buses can reference a route." actions={canEdit && <Button icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>Add route</Button>} />
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <AdminSection title={`${rows.length} routes`} actions={<select aria-label="Filter by mode" className="input h-9 w-auto" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}><option value="all">All modes</option><option value="train">Railway</option><option value="bus">Bus</option></select>}>
        {list.loading ? <Spinner /> : list.error ? <div className="p-4"><Alert kind="error">{list.error}</Alert></div> : (
          <TableWrap>
            <table className="table-base min-w-[52rem]">
              <thead><tr><th>Name</th><th>Mode</th><th>Stops</th><th>Distance</th><th>Duration</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="font-medium">{r.name} {r.isDemo && <DemoBadge />}</td>
                    <td className="capitalize">{r.mode === "train" ? "Railway" : "Bus"}</td>
                    <td className="max-w-xs truncate text-xs" title={r.stops.map((s) => stopLabel(r.mode === "train" ? "station" : "city", s)).join(" → ")}>{r.stops.join(" → ")}</td>
                    <td>{r.distanceKm} km</td>
                    <td>{formatDuration(r.durationMin)}</td>
                    <td><StatusBadge status={r.active ? "AVAILABLE" : "CLOSED"} label={r.active ? "Active" : "Inactive"} /></td>
                    <td className="whitespace-nowrap text-right">
                      {canEdit && <>
                        <button className="rounded p-1.5 hover:bg-canvas" aria-label={`Edit ${r.name}`} onClick={() => setEditing(r)}><Pencil className="size-4" /></button>
                        <button className="rounded p-1.5 hover:bg-canvas" aria-label={`${r.active ? "Deactivate" : "Activate"} ${r.name}`} onClick={() => act(() => adminApi("setEntityActive", { collection: "routes", id: r.id, active: !r.active }), "Route updated.")}><Power className="size-4" /></button>
                        <button className="rounded p-1.5 text-red-700 hover:bg-red-50" aria-label={`Delete ${r.name}`} onClick={() => confirm(`Delete route ${r.name}?`) && act(() => adminApi("deleteEntity", { collection: "routes", id: r.id }), "Route deleted.")}><Trash2 className="size-4" /></button>
                      </>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </AdminSection>
      {editing && <RouteEditor initial={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setMsg({ kind: "success", text: "Route saved." }); void list.reload(); }} />}
    </div>
  );
}

function RouteEditor({ initial, onClose, onSaved }: { initial: RouteDoc | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    mode: initial?.mode ?? "bus",
    name: initial?.name ?? "",
    stops: initial?.stops ?? [],
    distanceKm: String(initial?.distanceKm ?? ""),
    durationMin: String(initial?.durationMin ?? ""),
    active: initial?.active ?? true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const stops = f.stops;
    const kind = f.mode === "train" ? "station" : "city";
    if (stops.length < 2) { setError("Add at least two stops: source and destination."); return; }
    if (!allKnown(kind, stops)) { setError(`Some stops are not on Surya's ${kind} list (shown in red). Remove them and pick from the list.`); return; }
    setBusy(true); setErrors({}); setError(null);
    try {
      await adminApi("upsertRoute", { id: initial?.id, mode: f.mode, name: f.name, source: stops[0] ?? "", destination: stops.at(-1) ?? "", stops, distanceKm: Number(f.distanceKm), durationMin: Number(f.durationMin), active: f.active });
      onSaved();
    } catch (e) { if (e instanceof ApiError) setErrors(e.fields); setError(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open size="lg" onClose={onClose} title={initial ? "Edit route" : "Add route"} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save route</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectInput label="Mode" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as "train" | "bus", stops: e.target.value === f.mode ? f.stops : [] })} options={[{ value: "bus", label: "Bus" }, { value: "train", label: "Railway" }]} />
        <TextInput label="Route name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} error={errors.name} placeholder="e.g. Bengaluru – Mysuru corridor" />
        <div className="sm:col-span-2">
          <StopsPicker kind={f.mode === "train" ? "station" : "city"} label={f.mode === "train" ? "Stations in order" : "Cities in order"} value={f.stops} onChange={(stops) => setF({ ...f, stops })} />
        </div>
        <TextInput label="Distance (km)" type="number" value={f.distanceKm} onChange={(e) => setF({ ...f, distanceKm: e.target.value })} error={errors.distanceKm} />
        <TextInput label="Typical duration (min)" type="number" value={f.durationMin} onChange={(e) => setF({ ...f, durationMin: e.target.value })} error={errors.durationMin} />
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active</label>
        <div className="sm:col-span-2"><FieldErrors fields={Object.fromEntries(Object.entries(errors).filter(([k]) => !["name", "distanceKm", "durationMin"].includes(k)))} /></div>
        {error && <div className="sm:col-span-2"><Alert kind="error">{error}</Alert></div>}
      </div>
    </Modal>
  );
}
