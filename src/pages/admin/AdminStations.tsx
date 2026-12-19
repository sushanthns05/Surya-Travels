import { useEffect, useMemo, useState } from "react";
import { MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Modal, PageHeader, Spinner, TextInput } from "@/components/common/ui";
import { adminApi, ApiError, errorMessage } from "@/services/api";
import { loadCustomStations } from "@/services/stations";
import { useCanEdit } from "./AdminApp";
import { AdminSection, TableWrap } from "./adminCommon";

interface StationRow { code: string; name: string; city: string; state: string; lat: number | null; lng: number | null; custom: boolean }

const PAGE = 100;

export function AdminStations() {
  const canEdit = useCanEdit();
  const [rows, setRows] = useState<StationRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [state, setState] = useState("all");
  const [kind, setKind] = useState<"all" | "builtin" | "custom">("all");
  const [shown, setShown] = useState(PAGE);
  const [editing, setEditing] = useState<StationRow | "new" | null>(null);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const reload = async () => {
    setLoadError(null);
    try {
      const r = await adminApi<{ stations: StationRow[] }>("listStations");
      setRows(r.stations);
    } catch (e) {
      setLoadError(errorMessage(e));
    }
  };
  useEffect(() => { void reload(); }, []);

  const states = useMemo(() => [...new Set((rows ?? []).map((r) => r.state))].sort(), [rows]);
  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (rows ?? []).filter((r) =>
      (state === "all" || r.state === state) &&
      (kind === "all" || (kind === "custom" ? r.custom : !r.custom)) &&
      (!term || r.code.toLowerCase().includes(term) || r.name.toLowerCase().includes(term) || r.city.toLowerCase().includes(term)),
    );
  }, [rows, q, state, kind]);
  useEffect(() => setShown(PAGE), [q, state, kind]);

  const remove = async (r: StationRow) => {
    if (!confirm(`Delete station ${r.name} (${r.code})? This only works if no train or route uses it.`)) return;
    setMsg(null);
    try {
      await adminApi("deleteStation", { code: r.code });
      await Promise.all([reload(), loadCustomStations(true)]);
      setMsg({ kind: "success", text: `Station ${r.code} deleted.` });
    } catch (e) {
      setMsg({ kind: "error", text: errorMessage(e) });
    }
  };

  const customCount = (rows ?? []).filter((r) => r.custom).length;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Stations"
        subtitle="Every station on the Surya network. Built-in stations ship with the app; stations you add here appear in search, the train and route editors and tracking straight away."
        actions={canEdit && <Button icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>Add station</Button>}
      />
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <AdminSection
        title={rows ? `${filtered.length} of ${rows.length} stations${customCount ? ` · ${customCount} added by admins` : ""}` : "Stations"}
        actions={
          <div className="flex flex-wrap gap-2">
            <input aria-label="Search stations" className="input h-9 w-56" placeholder="Search code, name or city" value={q} onChange={(e) => setQ(e.target.value)} />
            <select aria-label="Filter by state" className="input h-9 w-auto" value={state} onChange={(e) => setState(e.target.value)}>
              <option value="all">All states</option>
              {states.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select aria-label="Filter by type" className="input h-9 w-auto" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              <option value="all">All stations</option>
              <option value="builtin">Built-in</option>
              <option value="custom">Added by admins</option>
            </select>
          </div>
        }
      >
        {loadError ? <div className="p-4"><Alert kind="error">{loadError}</Alert></div> : !rows ? <Spinner /> : filtered.length === 0 ? (
          <p className="p-4 text-sm text-muted">No stations match these filters.</p>
        ) : (
          <>
            <TableWrap>
              <table className="table-base min-w-[48rem]">
                <thead><tr><th>Code</th><th>Station</th><th>City</th><th>State</th><th>Map position</th><th>Type</th><th className="text-right">Actions</th></tr></thead>
                <tbody>
                  {filtered.slice(0, shown).map((r) => (
                    <tr key={r.code}>
                      <td className="font-mono text-xs font-semibold">{r.code}</td>
                      <td className="font-medium">{r.name}</td>
                      <td>{r.city}</td>
                      <td>{r.state}</td>
                      <td className="text-xs text-muted">
                        {r.lat !== null && r.lng !== null ? (
                          <a className="inline-flex items-center gap-1 text-royal-700 hover:underline" href={`https://www.openstreetmap.org/?mlat=${r.lat}&mlon=${r.lng}#map=13/${r.lat}/${r.lng}`} target="_blank" rel="noreferrer">
                            <MapPin className="size-3" />{r.lat.toFixed(3)}, {r.lng.toFixed(3)}
                          </a>
                        ) : "—"}
                      </td>
                      <td>{r.custom ? <Badge tone="blue">Added by admin</Badge> : <Badge>Built-in</Badge>}</td>
                      <td className="whitespace-nowrap text-right">
                        {canEdit && r.custom && <>
                          <button className="rounded p-1.5 hover:bg-canvas" aria-label={`Edit ${r.name}`} onClick={() => setEditing(r)}><Pencil className="size-4" /></button>
                          <button className="rounded p-1.5 text-red-700 hover:bg-red-50" aria-label={`Delete ${r.name}`} onClick={() => void remove(r)}><Trash2 className="size-4" /></button>
                        </>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            {filtered.length > shown && (
              <div className="flex justify-center p-3">
                <Button variant="outline" size="sm" onClick={() => setShown((n) => n + PAGE)}>Show {Math.min(PAGE, filtered.length - shown)} more</Button>
              </div>
            )}
          </>
        )}
      </AdminSection>
      {editing && (
        <StationEditor
          initial={editing === "new" ? null : editing}
          states={states}
          onClose={() => setEditing(null)}
          onSaved={async (code) => {
            setEditing(null);
            await Promise.all([reload(), loadCustomStations(true)]);
            setMsg({ kind: "success", text: `Station ${code} saved. It now appears in search and in the train and route editors.` });
          }}
        />
      )}
    </div>
  );
}

function StationEditor({ initial, states, onClose, onSaved }: { initial: StationRow | null; states: string[]; onClose: () => void; onSaved: (code: string) => void }) {
  const [f, setF] = useState({
    code: initial?.code ?? "",
    name: initial?.name ?? "",
    city: initial?.city ?? "",
    state: initial?.state ?? "",
    lat: initial?.lat != null ? String(initial.lat) : "",
    lng: initial?.lng != null ? String(initial.lng) : "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  const save = async () => {
    const lat = Number(f.lat), lng = Number(f.lng);
    const local: Record<string, string> = {};
    if (!f.lat.trim() || Number.isNaN(lat)) local.lat = "Enter the latitude, e.g. 14.6195";
    if (!f.lng.trim() || Number.isNaN(lng)) local.lng = "Enter the longitude, e.g. 74.8354";
    if (Object.keys(local).length) { setErrors(local); return; }
    setBusy(true); setErrors({}); setError(null);
    try {
      const r = await adminApi<{ code: string }>("upsertStation", { mode: initial ? "update" : "create", code: f.code, name: f.name, city: f.city, state: f.state, lat, lng });
      onSaved(r.code);
    } catch (e) {
      if (e instanceof ApiError) setErrors(e.fields);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={initial ? `Edit ${initial.code}` : "Add station"} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save station</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextInput label="Station code" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} error={errors.code} disabled={!!initial} maxLength={7} placeholder="e.g. SRSI" hint={initial ? "Codes can't change once trains may use them." : "2–7 letters or digits. Must not match an existing station."} required />
        <TextInput label="Station name" value={f.name} onChange={set("name")} error={errors.name} placeholder="e.g. Sirsi" required />
        <TextInput label="City" value={f.city} onChange={set("city")} error={errors.city} placeholder="e.g. Sirsi" required />
        <div>
          <TextInput label="State" value={f.state} onChange={set("state")} error={errors.state} list="admin-station-states" placeholder="e.g. Karnataka" required />
          <datalist id="admin-station-states">{states.map((s) => <option key={s} value={s} />)}</datalist>
        </div>
        <TextInput label="Latitude" inputMode="decimal" value={f.lat} onChange={set("lat")} error={errors.lat} placeholder="e.g. 14.6195" required />
        <TextInput label="Longitude" inputMode="decimal" value={f.lng} onChange={set("lng")} error={errors.lng} placeholder="e.g. 74.8354" required />
        <p className="text-xs text-muted sm:col-span-2">
          The map position places the station on live-tracking maps. On OpenStreetMap or Google Maps, right-click the station to copy its latitude and longitude.
        </p>
        {error && <div className="sm:col-span-2"><Alert kind="error">{error}</Alert></div>}
      </div>
    </Modal>
  );
}
