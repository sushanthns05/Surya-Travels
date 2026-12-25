import { useEffect, useMemo, useState } from "react";
import { collection, doc, getDoc, getDocs, orderBy, query } from "@/services/store";
import { CalendarClock, Eye, Radio, Timer } from "lucide-react";
import { Alert, Badge, Button, EmptyState, Modal, PageHeader, SelectInput, Spinner, StatusBadge, TextInput, Tabs } from "@/components/common/ui";
import { SeatMap, type DeckView, type SeatView } from "@/components/seats/SeatMap";
import { db } from "@/services/store";
import { adminApi, errorMessage } from "@/services/api";
import { addDays, dayOfWeek, formatDateIST, getCity, lastRunOver, todayIST, type Bus, type ClassAvailability, type Train, type TrainClass, BUS_DELAY_REASONS, TRAIN_DELAY_REASONS } from "@shared";
import { useCanEdit } from "./AdminApp";
import { AdminSection, TableWrap } from "./adminCommon";

interface Schedule { id: string; mode: string; entityId: string; date: string; bookingOpen: boolean; cancelled: boolean; note?: string | null }
type Entity = { id: string; label: string; runningDays: number[]; raw: Train | Bus };

export function AdminSchedules() {
  const [mode, setMode] = useState<"bus" | "train">("bus");
  const [entities, setEntities] = useState<Entity[]>([]);
  const [entityId, setEntityId] = useState("");
  const [from, setFrom] = useState(todayIST());
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editDate, setEditDate] = useState<string | null>(null);
  const [inspectDate, setInspectDate] = useState<string | null>(null);
  const [delayDate, setDelayDate] = useState<string | null>(null);

  useEffect(() => {
    setEntityId("");
    const coll = mode === "train" ? "trains" : "buses";
    getDocs(query(collection(db, coll), orderBy(mode === "train" ? "number" : "fleetNo")))
      .then((s) => {
        const list = s.docs.filter((d) => mode !== "train" || !lastRunOver(d.data() as Train, Date.now())).map((d) => {
          const raw = { id: d.id, ...d.data() } as Train | Bus;
          const label = mode === "train" ? `${(raw as Train).number} ${(raw as Train).name}` : `${(raw as Bus).fleetNo} · ${(raw as Bus).operatorName} · ${getCity((raw as Bus).fromCityId)?.name} → ${getCity((raw as Bus).toCityId)?.name} ${(raw as Bus).departureTime}`;
          return { id: d.id, label, runningDays: raw.runningDays, raw };
        });
        setEntities(list);
        setEntityId(list[0]?.id ?? "");
      })
      .catch((e) => setError(errorMessage(e)));
  }, [mode]);

  const load = async () => {
    if (!entityId) return;
    setLoading(true);
    setError(null);
    try {
      const r = await adminApi<{ schedules: Schedule[] }>("listSchedules", { mode, entityId, fromDate: from, days: 21 });
      setSchedules(r.schedules);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [entityId, from]);

  const entity = entities.find((e) => e.id === entityId);
  const dates = useMemo(() => Array.from({ length: 21 }, (_, i) => addDays(from, i)), [from]);
  const byDate = new Map(schedules.map((s) => [s.date, s]));

  return (
    <div className="space-y-4">
      <PageHeader title="Schedules & inventory" subtitle="Open or close bookings for specific dates, cancel a departure, set per-date train capacity and inspect seat inventory." />
      <Tabs value={mode} onChange={setMode} tabs={[{ value: "bus", label: "Bus departures" }, { value: "train", label: "Train journeys" }]} />
      <div className="card grid gap-3 p-4 sm:grid-cols-[1fr_12rem]">
        <SelectInput label={mode === "train" ? "Train" : "Bus"} value={entityId} onChange={(e) => setEntityId(e.target.value)} options={entities.length ? entities.map((e) => ({ value: e.id, label: e.label })) : [{ value: "", label: "None configured" }]} />
        <TextInput label="From date" type="date" value={from} onChange={(e) => setFrom(e.target.value || todayIST())} />
      </div>
      {error && <Alert kind="error">{error}</Alert>}
      {!entity ? (
        <EmptyState icon={<CalendarClock className="size-6" />} title={`No ${mode === "train" ? "trains" : "buses"} configured`}>Add one first, then manage its dates here.</EmptyState>
      ) : (
        <AdminSection title={`Next 21 days from ${formatDateIST(from)}`}>
          {loading ? <Spinner /> : (
            <TableWrap>
              <table className="table-base min-w-[44rem]">
                <thead><tr><th>Date</th><th>Runs?</th><th>Booking</th><th>Note</th><th className="text-right">Actions</th></tr></thead>
                <tbody>
                  {dates.map((d) => {
                    const s = byDate.get(d);
                    const runs = entity.runningDays.includes(dayOfWeek(d));
                    const status = !runs ? "Not scheduled" : s?.cancelled ? "Cancelled" : s?.bookingOpen === false ? "Closed" : "Open";
                    return (
                      <tr key={d} className={!runs ? "text-muted" : undefined}>
                        <td className="whitespace-nowrap">{formatDateIST(d)}</td>
                        <td>{runs ? "Yes" : "No"}</td>
                        <td><StatusBadge status={status === "Open" ? "AVAILABLE" : status === "Cancelled" ? "FAILED" : "CLOSED"} label={status} /> {s && <Badge className="ml-1">override</Badge>}</td>
                        <td className="max-w-xs truncate text-xs">{s?.note ?? ""}</td>
                        <td className="whitespace-nowrap text-right">
                          {runs && (
                            <>
                              <Button size="sm" variant="ghost" icon={<Eye className="size-4" />} onClick={() => setInspectDate(d)}>Inventory</Button>
                              {(
                                <>
                                  <Button size="sm" variant="ghost" icon={<Timer className="size-4" />} onClick={() => setDelayDate(d)}>Delay</Button>
                                  <a href={`/${mode === "train" ? "trains" : "buses"}/${entity.id}/running?date=${d}`} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-sm font-semibold text-royal-700 hover:bg-royal-50"><Radio className="size-4" /> Live</a>
                                </>
                              )}
                              <Button size="sm" variant="outline" onClick={() => setEditDate(d)}>Edit</Button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableWrap>
          )}
        </AdminSection>
      )}
      {editDate && entity && <ScheduleEditor mode={mode} entity={entity} date={editDate} current={byDate.get(editDate)} onClose={() => setEditDate(null)} onSaved={() => { setEditDate(null); void load(); }} />}
      {delayDate && entity && mode === "train" && <DelayEditor train={entity.raw as Train} trainId={entity.id} date={delayDate} onClose={() => setDelayDate(null)} />}
      {delayDate && entity && mode === "bus" && <BusDelayEditor bus={entity.raw as Bus} busId={entity.id} date={delayDate} onClose={() => setDelayDate(null)} />}
      {inspectDate && entity && <InventoryViewer mode={mode} entity={entity} date={inspectDate} onClose={() => setInspectDate(null)} />}
    </div>
  );
}

function ScheduleEditor({ mode, entity, date, current, onClose, onSaved }: { mode: "bus" | "train"; entity: Entity; date: string; current?: Schedule; onClose: () => void; onSaved: () => void }) {
  const canEdit = useCanEdit();
  const [bookingOpen, setBookingOpen] = useState(current?.bookingOpen ?? true);
  const [cancelled, setCancelled] = useState(current?.cancelled ?? false);
  const [note, setNote] = useState(current?.note ?? "");
  const train = mode === "train" ? (entity.raw as Train) : null;
  const [capacity, setCapacity] = useState<Record<string, string>>(train ? Object.fromEntries(Object.entries(train.classes).map(([k, v]) => [k, String(v!.capacity)])) : {});
  const [setCap, setSetCap] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await adminApi("manageSchedule", {
        mode, entityId: entity.id, date, bookingOpen, cancelled, note: note || undefined,
        ...(train && setCap ? { capacity: Object.fromEntries(Object.entries(capacity).map(([k, v]) => [k, Number(v)])) } : {}),
      });
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={`${entity.label.split(" · ")[0]} — ${formatDateIST(date)}`} footer={<><Button variant="outline" onClick={onClose}>Close</Button>{canEdit && <Button loading={busy} onClick={save}>Save schedule</Button>}</>}>
      <div className="space-y-3 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={bookingOpen} disabled={!canEdit} onChange={(e) => setBookingOpen(e.target.checked)} /> Bookings open for this date</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={cancelled} disabled={!canEdit} onChange={(e) => setCancelled(e.target.checked)} /> Departure cancelled (hidden from search)</label>
        <p className="text-xs text-muted">Closing or cancelling a date stops new bookings. Existing bookings are not changed automatically — review them in Bookings and cancel with a reason so customers are refunded and notified.</p>
        <TextInput label="Internal note" value={note} maxLength={200} disabled={!canEdit} onChange={(e) => setNote(e.target.value)} />
        {train && (
          <fieldset className="rounded-lg border border-line p-3">
            <label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={setCap} disabled={!canEdit} onChange={(e) => setSetCap(e.target.checked)} /> Override per-class capacity for this journey</label>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {Object.keys(capacity).map((c) => (
                <TextInput key={c} label={c} type="number" min={0} disabled={!setCap || !canEdit} value={capacity[c]} onChange={(e) => setCapacity((x) => ({ ...x, [c]: e.target.value }))} />
              ))}
            </div>
          </fieldset>
        )}
        {error && <Alert kind="error">{error}</Alert>}
      </div>
    </Modal>
  );
}

function InventoryViewer({ mode, entity, date, onClose }: { mode: "bus" | "train"; entity: Entity; date: string; onClose: () => void }) {
  const [bus, setBus] = useState<{ seats: SeatView[]; layout: { decks: DeckView[] }; bookingOpen: boolean } | null>(null);
  const [train, setTrain] = useState<ClassAvailability[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (mode === "bus") {
      adminApi<{ seats: SeatView[]; layout: { decks: DeckView[] }; bookingOpen: boolean }>("getSeatInventory", { busId: entity.id, date }).then(setBus).catch((e) => setError(errorMessage(e)));
    } else {
      const t = entity.raw as Train;
      adminApi<{ classes: ClassAvailability[] }>("getTrainInventory", { trainId: entity.id, from: t.stops[0].code, to: t.stops[t.stops.length - 1].code, date }).then((r) => setTrain(r.classes)).catch((e) => setError(errorMessage(e)));
    }
  }, [mode, entity, date]);
  const counts = bus ? { total: bus.seats.length, booked: bus.seats.filter((s) => s.state === "BOOKED").length, held: bus.seats.filter((s) => s.state === "HELD").length } : null;
  return (
    <Modal open size="lg" onClose={onClose} title={`Inventory — ${formatDateIST(date)}`}>
      {error ? <Alert kind="error">{error}</Alert> : mode === "bus" ? (
        !bus ? <Spinner /> : (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2 text-sm">
              <Badge>{counts!.total} seats</Badge><Badge tone="red">{counts!.booked} booked</Badge><Badge tone="amber">{counts!.held} on hold</Badge><Badge tone="green">{counts!.total - counts!.booked - counts!.held} available</Badge>
              <StatusBadge status={bus.bookingOpen ? "AVAILABLE" : "CLOSED"} label={bus.bookingOpen ? "Booking open" : "Booking closed"} />
            </div>
            <SeatMap decks={bus.layout.decks} seats={bus.seats} selected={[]} onToggle={() => undefined} disabled />
          </div>
        )
      ) : !train ? <Spinner /> : (
        <div className="space-y-2">
          <p className="text-xs text-muted">Full-route availability (train start date). Counts are live Surya Travels bookings.</p>
          <table className="table-base">
            <thead><tr><th>Class</th><th>Status</th><th>Count</th><th>Fare (full route)</th></tr></thead>
            <tbody>{train.map((c) => <tr key={c.classCode}><td><Badge>{c.classCode as TrainClass}</Badge></td><td><StatusBadge status={c.status} /></td><td>{c.count}</td><td>₹{(c.farePaise / 100).toLocaleString("en-IN")}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

/** Operations report a running delay for one run; customers see it on the live running-status page. */
function DelayEditor({ train, trainId, date, onClose }: { train: Train; trainId: string; date: string; onClose: () => void }) {
  const canEdit = useCanEdit();
  const [minutes, setMinutes] = useState("0");
  const [fromStation, setFromStation] = useState(train.stops[0].code);
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getDoc(doc(db, "trainRunStatus", `${trainId}_${date}`))
      .then((s) => {
        const d = s.data();
        if (d) {
          setMinutes(String(d.delayMinutes ?? 0));
          setFromStation(d.fromStation ?? train.stops[0].code);
          setNote(d.note ?? "");
          setReason(d.reason ?? "");
        }
      })
      .catch(() => undefined);
  }, [trainId, date, train]);
  const save = async () => {
    const m = Number(minutes);
    if (!Number.isInteger(m) || m < 0 || m > 1440) return setError("Enter a delay between 0 and 1440 minutes.");
    if (m > 0 && !reason) return setError("Choose the reason for the delay.");
    setBusy(true);
    setError(null);
    try {
      await adminApi("reportTrainDelay", { trainId, startDate: date, delayMinutes: m, fromStation, note: note || null, reason: m > 0 ? reason : null });
      setSaved(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={`Running delay — ${train.number}, run of ${formatDateIST(date)}`} footer={<><Button variant="outline" onClick={onClose}>Close</Button>{canEdit && <Button loading={busy} onClick={save}>{Number(minutes) > 0 ? "Publish delay" : "Publish: on time"}</Button>}</>}>
      <div className="space-y-3 text-sm">
        <p className="text-xs text-muted">The delay and its reason show on the public live tracking page, and expected times from the chosen station onwards move with it. Use this when the train has no crew GPS on board; when live GPS is on, the delay measured from GPS is shown instead and your reason stays on the page. Set 0 to clear it. Every change is audit-logged.</p>
        <OnTimeSwitch delayed={Number(minutes) > 0} disabled={!canEdit} onChange={(d) => setMinutes(d ? (Number(minutes) > 0 ? minutes : "15") : "0")} />
        {Number(minutes) > 0 && (
          <>
        <TextInput label="Delay (minutes)" type="number" min={0} max={1440} value={minutes} disabled={!canEdit} onChange={(e) => setMinutes(e.target.value)} />
        <SelectInput label="Reason for the delay" value={reason} disabled={!canEdit} onChange={(e) => setReason(e.target.value)} options={[{ value: "", label: "Choose a reason…" }, ...Object.entries(TRAIN_DELAY_REASONS).map(([value, label]) => ({ value, label }))]} />
          </>
        )}
        <SelectInput label="Late from station" value={fromStation} disabled={!canEdit} onChange={(e) => setFromStation(e.target.value)} options={train.stops.map((s) => ({ value: s.code, label: `${s.code}${s.departure ? ` (dep ${s.departure})` : ` (arr ${s.arrival})`}` }))} />
        <TextInput label="Public note (optional, e.g. diverted via Hassan)" value={note} maxLength={200} disabled={!canEdit} onChange={(e) => setNote(e.target.value)} />
        {saved && <Alert kind="success">Delay published. Customers tracking this train see it now.</Alert>}
        {error && <Alert kind="error">{error}</Alert>}
      </div>
    </Modal>
  );
}

/** The first choice in a delay form: is the run on time or late? */
function OnTimeSwitch({ delayed, disabled, onChange }: { delayed: boolean; disabled: boolean; onChange: (delayed: boolean) => void }) {
  return (
    <div className="grid grid-cols-2 gap-1 rounded-xl bg-canvas p-1" role="radiogroup" aria-label="Running status">
      {[false, true].map((d) => (
        <button
          key={String(d)}
          type="button"
          role="radio"
          aria-checked={delayed === d}
          disabled={disabled}
          onClick={() => onChange(d)}
          className={`rounded-lg py-2 text-sm font-semibold ${delayed === d ? (d ? "bg-red-600 text-white shadow" : "bg-emerald-600 text-white shadow") : "text-muted"}`}
        >
          {d ? "Delayed" : "On time"}
        </button>
      ))}
    </div>
  );
}

function BusDelayEditor({ bus, busId, date, onClose }: { bus: Bus; busId: string; date: string; onClose: () => void }) {
  const canEdit = useCanEdit();
  const points = [...bus.boardingPoints, ...bus.droppingPoints];
  const [minutes, setMinutes] = useState("0");
  const [fromPointId, setFromPointId] = useState(points[0].id);
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getDoc(doc(db, "busRunStatus", `${busId}_${date}`))
      .then((s) => {
        const d = s.data();
        if (d) {
          setMinutes(String(d.delayMinutes ?? 0));
          setFromPointId(d.fromPointId ?? points[0].id);
          setNote(d.note ?? "");
          setReason(d.reason ?? "");
        }
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busId, date]);
  const save = async () => {
    const m = Number(minutes);
    if (!Number.isInteger(m) || m < 0 || m > 1440) return setError("Enter a delay between 0 and 1440 minutes.");
    if (m > 0 && !reason) return setError("Choose the reason for the delay.");
    setBusy(true);
    setError(null);
    try {
      await adminApi("reportBusDelay", { busId, date, delayMinutes: m, fromPointId, note: note || null, reason: m > 0 ? reason : null });
      setSaved(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={`Running delay — ${bus.fleetNo}, ${formatDateIST(date)}`} footer={<><Button variant="outline" onClick={onClose}>Close</Button>{canEdit && <Button loading={busy} onClick={save}>{Number(minutes) > 0 ? "Publish delay" : "Publish: on time"}</Button>}</>}>
      <div className="space-y-3 text-sm">
        <p className="text-xs text-muted">Shifts expected times from the chosen point onwards on the public live bus status page. Set 0 to clear. Audit-logged.</p>
        <OnTimeSwitch delayed={Number(minutes) > 0} disabled={!canEdit} onChange={(d) => setMinutes(d ? (Number(minutes) > 0 ? minutes : "15") : "0")} />
        {Number(minutes) > 0 && (
          <>
        <TextInput label="Delay (minutes)" type="number" min={0} max={1440} value={minutes} disabled={!canEdit} onChange={(e) => setMinutes(e.target.value)} />
        <SelectInput label="Reason for the delay" value={reason} disabled={!canEdit} onChange={(e) => setReason(e.target.value)} options={[{ value: "", label: "Choose a reason…" }, ...Object.entries(BUS_DELAY_REASONS).map(([value, label]) => ({ value, label }))]} />
          </>
        )}
        <SelectInput label="Late from point" value={fromPointId} disabled={!canEdit} onChange={(e) => setFromPointId(e.target.value)} options={points.map((p) => ({ value: p.id, label: `${p.name} (${p.time})` }))} />
        <TextInput label="Public note (optional)" value={note} maxLength={200} disabled={!canEdit} onChange={(e) => setNote(e.target.value)} />
        {saved && <Alert kind="success">Delay published. The live status page picks it up within a minute.</Alert>}
        {error && <Alert kind="error">{error}</Alert>}
      </div>
    </Modal>
  );
}
