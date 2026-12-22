import { useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { Alert, Badge, Button, Modal, PageHeader, Spinner, StatusBadge, Tabs, TextInput } from "@/components/common/ui";
import { useAsync } from "@/hooks/useAsync";
import { adminApi, ApiError, errorMessage, publicApi } from "@/services/api";
import { addDays, formatDateTimeIST, formatINR, getStation, MEAL_STATUS_LABELS, todayIST, type MealItem, type MealOrder, type MealStatus } from "@shared";
import { useCanEdit } from "./AdminApp";
import { AdminSection, FieldErrors, TableWrap } from "./adminCommon";

type Order = MealOrder & { reference: string; trainNumber: string; trainName: string; seats: { name: string; label: string }[]; phone: string | null };

/** Meals customers order for their train: what to prepare and hand over, and the menu. No money is handled here. */
export function AdminMeals() {
  const [tab, setTab] = useState<"orders" | "menu">("orders");
  const { data: config } = useAsync(() => publicApi<{ booking?: { meals?: boolean } }>("getConfig"), []);
  return (
    <div className="space-y-4">
      <PageHeader title="Meals" subtitle="Customers order for their train journey and pay the staff on delivery. Nothing is charged online." />
      {config && !config.booking?.meals && <Alert kind="info">Customers can't order yet. Add your menu first, then switch on Meal orders in Settings → Booking rules.</Alert>}
      <Tabs value={tab} onChange={setTab} tabs={[{ value: "orders", label: "Orders" }, { value: "menu", label: "Menu" }]} />
      {tab === "orders" ? <Orders /> : <Menu />}
    </div>
  );
}

function Orders() {
  const canEdit = useCanEdit();
  const [date, setDate] = useState(todayIST());
  const [train, setTrain] = useState("");
  const [station, setStation] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const { data, loading, error: failed, refresh } = useAsync(() => adminApi<{ orders: Order[] }>("listMealOrders", { date }), [date]);
  const rows = (data?.orders ?? []).filter((o) => (!train || o.trainNumber.startsWith(train)) && (!station || o.station === station.toUpperCase()));
  const open = rows.filter((o) => o.status === "ORDERED");
  // What the kitchen has to prepare for the orders shown.
  const totals = new Map<string, number>();
  for (const o of open) for (const i of o.items) totals.set(i.name, (totals.get(i.name) ?? 0) + i.qty);
  const mark = async (o: Order, status: MealStatus) => {
    const note = status === "CANCELLED" ? prompt(`Cancel the meal for ${o.reference}? Tell the customer why:`) : "";
    if (note === null) return;
    setBusy(o.id);
    setError(null);
    try {
      await adminApi("updateMealOrder", { orderId: o.id, status, ...(note ? { note } : {}) });
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <div className="card flex flex-wrap items-end gap-3 p-4">
        <TextInput label="Delivery date" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        <Button size="sm" variant="outline" onClick={() => setDate(addDays(todayIST(), 1))}>Tomorrow</Button>
        <TextInput label="Train number" inputMode="numeric" maxLength={6} value={train} onChange={(e) => setTrain(e.target.value.replace(/\D/g, ""))} />
        <TextInput label="Station code" maxLength={6} value={station} onChange={(e) => setStation(e.target.value.toUpperCase())} />
      </div>
      {error && <Alert kind="error">{error}</Alert>}
      {!!totals.size && <p className="card p-4 text-sm"><b>To prepare:</b> {[...totals].map(([n, q]) => `${q} × ${n}`).join(", ")}</p>}
      <AdminSection title={`${rows.length} ${rows.length === 1 ? "order" : "orders"}, ${open.length} still to deliver`}>
        {failed ? <div className="p-4"><Alert kind="error">{failed}</Alert></div> : loading && !data ? <Spinner /> : !rows.length ? <p className="p-6 text-center text-sm text-muted">No meal orders for this day.</p> : (
          <TableWrap>
            <table className="table-base min-w-[60rem]">
              <thead><tr><th>Arrives</th><th>Station</th><th>Train</th><th>Passenger and berth</th><th>Meal</th><th>To collect</th><th>Status</th><th /></tr></thead>
              <tbody>
                {rows.map((o) => (
                  <tr key={o.id}>
                    <td className="whitespace-nowrap">{formatDateTimeIST(o.dueEpoch)}</td>
                    <td>{o.stationName}</td>
                    <td className="text-xs"><b>{o.trainNumber}</b> {o.trainName}</td>
                    <td className="min-w-48 text-xs">{o.seats.map((s, i) => <p key={i}>{s.name} · {s.label}</p>)}<p className="text-muted">{o.reference} · {o.phone}</p></td>
                    <td className="text-sm">{o.items.map((i) => <p key={i.id}>{i.qty} × {i.name}</p>)}</td>
                    <td className="tabular-nums">{formatINR(o.totalPaise)}</td>
                    <td><StatusBadge status={o.status === "ORDERED" ? "PENDING" : o.status === "DELIVERED" ? "CONFIRMED" : "CANCELLED"} label={MEAL_STATUS_LABELS[o.status]} />{o.note && <p className="mt-1 max-w-40 text-xs text-muted">{o.note}</p>}</td>
                    <td className="whitespace-nowrap">
                      {canEdit && o.status === "ORDERED" && (
                        <span className="flex gap-1">
                          <Button size="sm" loading={busy === o.id} onClick={() => mark(o, "DELIVERED")}>Delivered</Button>
                          <Button size="sm" variant="outline" disabled={busy === o.id} onClick={() => mark(o, "NOT_DELIVERED")}>Not delivered</Button>
                          <Button size="sm" variant="ghost" disabled={busy === o.id} onClick={() => mark(o, "CANCELLED")}>Cancel</Button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </AdminSection>
    </>
  );
}

function Menu() {
  const canEdit = useCanEdit();
  const { data, loading, error, refresh } = useAsync(() => adminApi<{ items: MealItem[] }>("listMealItems"), []);
  const [editing, setEditing] = useState<MealItem | "new" | null>(null);
  return (
    <AdminSection title="Menu" actions={canEdit && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>Add item</Button>}>
      {error ? <div className="p-4"><Alert kind="error">{error}</Alert></div> : loading && !data ? <Spinner /> : !data?.items.length ? <p className="p-6 text-center text-sm text-muted">The menu is empty.</p> : (
        <ul className="divide-y divide-line">
          {data.items.map((i) => (
            <li key={i.id} className="flex items-center gap-3 px-4 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{i.name} <Badge tone={i.veg ? "green" : "red"}>{i.veg ? "Veg" : "Non-veg"}</Badge> {!i.active && <Badge>Off the menu</Badge>}</p>
                <p className="text-xs text-muted">{i.description}</p>
                <p className="text-xs text-muted">{i.stations.map((s) => getStation(s)?.name ?? s).join(", ")} · {i.trainIds.length ? `${i.trainIds.length} chosen trains` : "all trains"}</p>
              </div>
              <b className="tabular-nums">{formatINR(i.pricePaise)}</b>
              {canEdit && <button className="rounded p-1.5 hover:bg-canvas" aria-label={`Edit ${i.name}`} onClick={() => setEditing(i)}><Pencil className="size-4" /></button>}
            </li>
          ))}
        </ul>
      )}
      {editing && <ItemEditor initial={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void refresh(); }} />}
    </AdminSection>
  );
}

const list = (text: string) => text.split(/[\s,;]+/).filter(Boolean);

function ItemEditor({ initial, onClose, onSaved }: { initial: MealItem | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [price, setPrice] = useState(initial ? String(initial.pricePaise / 100) : "");
  const [veg, setVeg] = useState(initial?.veg ?? true);
  const [active, setActive] = useState(initial?.active ?? true);
  const [stations, setStations] = useState(initial?.stations.join(", ") ?? "");
  const [trains, setTrains] = useState("");
  const [trainIds, setTrainIds] = useState(initial?.trainIds ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = async () => {
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      const ids = [...trainIds];
      for (const number of list(trains)) {
        const found = (await publicApi<{ trains: { id: string; number: string }[] }>("findTrains", { q: number })).trains.find((t) => t.number === number);
        if (!found) throw new Error(`No active train has the number ${number}.`);
        if (!ids.includes(found.id)) ids.push(found.id);
      }
      await adminApi("upsertMealItem", { ...(initial ? { id: initial.id } : {}), name, description, veg, active, pricePaise: Math.round(Number(price) * 100), stations: list(stations.toUpperCase()), trainIds: ids });
      onSaved();
    } catch (e) {
      if (e instanceof ApiError) setErrors(e.fields);
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={initial ? `Edit ${initial.name}` : "Add a menu item"} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="space-y-3">
        <TextInput label="Name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        <TextInput label="What's in it (mention allergens such as nuts or milk)" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} />
        <TextInput label="Price (₹)" type="number" min={1} value={price} onChange={(e) => setPrice(e.target.value)} />
        <TextInput label="Station codes where it is handed over" placeholder="MYS, UBL" value={stations} onChange={(e) => setStations(e.target.value)} />
        <TextInput label="Only on these train numbers (empty = every train)" value={trains} onChange={(e) => setTrains(e.target.value)} hint={trainIds.length ? `Already limited to ${trainIds.length} trains; numbers here are added.` : undefined} />
        {!!trainIds.length && <Button size="sm" variant="ghost" onClick={() => setTrainIds([])}>Offer on every train again</Button>}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={veg} onChange={(e) => setVeg(e.target.checked)} /> Vegetarian</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> On the menu</label>
        <FieldErrors fields={errors} />
        {error && <Alert kind="error">{error}</Alert>}
      </div>
    </Modal>
  );
}
