import { useEffect, useMemo, useState } from "react";
import { Download, Mail, Pencil, Search, XCircle } from "lucide-react";
import { Alert, Badge, Button, EmptyState, Modal, PageHeader, SelectInput, Spinner, StatusBadge, TextInput } from "@/components/common/ui";
import { adminApi, errorMessage } from "@/services/api";
import { addDays, formatDateTimeIST, HELD_QUOTAS, heldTotal, ID_PROOF_LABELS, QUOTA_NAMES, stockOf, todayIST, TRAIN_CLASS_NAMES, type IdProofType, type Quota, type QuotaCounts, type TrainClass } from "@shared";
import { useCanEdit } from "./AdminApp";
import { AdminSection, TableWrap } from "./adminCommon";
import { BookingDetails } from "./AdminBookings";

interface Allocation { status: "CNF" | "RAC" | "WL" | "CHILD_NO_BERTH" | "CAN"; label: string; bookingLabel?: string; coach?: string; berth?: number; berthType?: string; position?: number }
interface Berth { coach: string; berth: number; berthType: string }
interface ChartRow {
  bookingId: string;
  index: number;
  reference: string;
  bookingStatus: string;
  paymentStatus: string;
  chartPrepared: boolean;
  classCode: TrainClass;
  quota: Quota;
  from: string;
  to: string;
  /** Station the customer changed to, when they don't board at `from`. */
  boardAt?: string | null;
  currentBooking?: boolean;
  journeyDate: string;
  contact: { email: string; phone: string };
  bookedAt: number | null;
  name: string;
  age: number;
  gender: "M" | "F" | "O";
  allocation: Allocation | null;
  /** Photo ID to check on board, on the row of the passenger it belongs to. */
  idProof?: { type: IdProofType; last4: string } | null;
}
interface Inventory { classCode: TrainClass; quota: "GN" | "TQ"; capacity: number; booked: number; rac: number; wl: number; blocked: number; blockedReason: string | null; freeBerths: Berth[]; quotaHeld?: QuotaCounts; quotaSold?: QuotaCounts }
interface Chart { train: { id: string; number: string; name: string }; startDate: string; inventory: Inventory[]; passengers: ChartRow[] }
interface TrainInfo { id: string; number: string; name: string; classes: { classCode: TrainClass; capacity: number }[] }

const GENDER: Record<string, string> = { M: "Male", F: "Female", O: "Other" };
const coachNo = (c?: string) => Number(c?.replace(/\D/g, "") ?? 0);

const idText = (r: ChartRow) => (r.idProof ? `${ID_PROOF_LABELS[r.idProof.type]} ending ${r.idProof.last4}` : "");

function csvOf(rows: ChartRow[]) {
  const head = ["Status", "Coach", "Berth", "Type", "Booked as", "Passenger", "Age", "Gender", "Class", "Quota", "From", "Boards at", "To", "Reference", "Booking status", "Phone", "Email", "Photo ID"];
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = rows.map((r) => [r.allocation?.label ?? "", r.allocation?.coach ?? "", r.allocation?.berth ?? "", r.allocation?.berthType ?? "", r.allocation?.bookingLabel ?? "", r.name, r.age, GENDER[r.gender] ?? r.gender, r.classCode, r.quota, r.from, r.boardAt ?? r.from, r.to, r.reference, r.bookingStatus, r.contact.phone, r.contact.email, idText(r)].map(esc).join(","));
  return [head.join(","), ...lines].join("\n");
}

export function AdminTrainChart() {
  const canEdit = useCanEdit();
  const [trainNumber, setTrainNumber] = useState("");
  const [date, setDate] = useState(addDays(todayIST(), 1));
  const [chart, setChart] = useState<Chart | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [cls, setCls] = useState<string>("");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<ChartRow | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [blocking, setBlocking] = useState<TrainClass | null>(null);
  const [emailing, setEmailing] = useState(false);
  const [info, setInfo] = useState<TrainInfo | null>(null);

  const load = async (keepMsg = false) => {
    if (!/^\d{4,6}$/.test(trainNumber.trim())) return setError("Enter a train number, for example 14109.");
    setLoading(true);
    setError(null);
    if (!keepMsg) setMsg(null);
    try {
      const [c, t] = await Promise.all([
        adminApi<Chart>("getTrainChart", { trainNumber: trainNumber.trim(), startDate: date }),
        adminApi<TrainInfo>("findTrainByNumber", { number: trainNumber.trim() }),
      ]);
      setChart(c);
      setInfo(t);
      if (cls && !c.passengers.some((p) => p.classCode === cls) && !c.inventory.some((i) => i.classCode === cls)) setCls("");
    } catch (e) {
      setError(errorMessage(e));
      setChart(null);
    } finally {
      setLoading(false);
    }
  };

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (chart?.passengers ?? []).filter(
      (r) => (!cls || r.classCode === cls) && (!term || `${r.name} ${r.reference} ${r.contact.phone} ${r.contact.email}`.toLowerCase().includes(term)),
    );
  }, [chart, cls, q]);
  const cnf = rows.filter((r) => r.allocation?.status === "CNF" || r.allocation?.status === "CHILD_NO_BERTH").sort((a, b) => a.classCode.localeCompare(b.classCode) || coachNo(a.allocation?.coach) - coachNo(b.allocation?.coach) || (a.allocation?.berth ?? 0) - (b.allocation?.berth ?? 0));
  const rac = rows.filter((r) => r.allocation?.status === "RAC").sort((a, b) => a.classCode.localeCompare(b.classCode) || a.quota.localeCompare(b.quota) || (a.allocation?.position ?? 0) - (b.allocation?.position ?? 0));
  const wl = rows.filter((r) => r.allocation?.status === "WL").sort((a, b) => a.classCode.localeCompare(b.classCode) || a.quota.localeCompare(b.quota) || (a.allocation?.position ?? 0) - (b.allocation?.position ?? 0));
  const classes = [...new Set([...(info?.classes.map((c) => c.classCode) ?? []), ...(chart?.inventory.map((i) => i.classCode) ?? []), ...(chart?.passengers.map((p) => p.classCode) ?? [])])];
  // One card per class (general quota, plus Tatkal when it has bookings), even before anyone has booked.
  const cards: Inventory[] = classes.flatMap((c) => {
    const gn = chart?.inventory.find((i) => i.classCode === c && i.quota === "GN") ?? { classCode: c, quota: "GN" as const, capacity: info?.classes.find((x) => x.classCode === c)?.capacity ?? 0, booked: 0, rac: 0, wl: 0, blocked: 0, blockedReason: null, freeBerths: [] };
    const tq = chart?.inventory.find((i) => i.classCode === c && i.quota === "TQ");
    return tq ? [gn, tq] : [gn];
  });

  const exportCsv = () => {
    if (!chart) return;
    const blob = new Blob([csvOf([...cnf, ...rac, ...wl])], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `chart-${chart.train.number}-${chart.startDate}${cls ? `-${cls}` : ""}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const cancelBooking = async (r: ChartRow) => {
    const reason = prompt(`Cancel booking ${r.reference} (all its passengers)? The refund follows the cancellation policy and RAC/WL passengers move up. Enter a reason:`);
    if (!reason || reason.trim().length < 3) return;
    try {
      await adminApi("adminCancelBooking", { bookingId: r.bookingId, reason: reason.trim() });
      setMsg(`Booking ${r.reference} cancelled.`);
      await load(true);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const table = (title: string, list: ChartRow[], kind: "CNF" | "RAC" | "WL") => (
    <AdminSection title={`${title} (${list.length})`} className="mt-6">
      {list.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted">No passengers.</p>
      ) : (
        <TableWrap>
          <table className="table-base min-w-[64rem]">
            <thead>
              <tr>
                <th>{kind === "CNF" ? "Coach / berth" : "Position"}</th>
                <th>Booked as</th>
                <th>Passenger</th>
                <th>Age</th>
                <th>Gender</th>
                <th>Class</th>
                <th>Journey</th>
                <th>Booking</th>
                <th>Contact</th>
                {canEdit && <th className="text-right">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={`${r.bookingId}-${r.index}`}>
                  <td className="whitespace-nowrap font-semibold">
                    {r.allocation?.status === "CNF" ? `${r.allocation.coach} / ${r.allocation.berth} ${r.allocation.berthType ?? ""}` : r.allocation?.label ?? "—"}
                  </td>
                  <td className="whitespace-nowrap text-xs text-muted">{r.allocation?.bookingLabel && r.allocation.bookingLabel !== r.allocation.label ? r.allocation.bookingLabel.replace(/^CNF \/ /, "CNF ") : "same"}</td>
                  <td className="font-medium">{r.name}{r.idProof && <div className="text-xs font-normal text-muted">{idText(r)}</div>}</td>
                  <td>{r.age}</td>
                  <td>{GENDER[r.gender] ?? r.gender}</td>
                  <td className="whitespace-nowrap">{r.classCode}{r.quota !== "GN" && <Badge tone="amber" className="ml-1">{QUOTA_NAMES[r.quota]}</Badge>}</td>
                  <td className="whitespace-nowrap text-xs">{r.from} → {r.to}{r.boardAt && <div className="font-semibold text-amber-700">Boards at {r.boardAt}</div>}{r.currentBooking && <div className="text-muted">Current booking</div>}</td>
                  <td className="whitespace-nowrap text-xs">
                    <button className="font-mono font-semibold text-royal-700" onClick={() => setViewing(r.bookingId)}>{r.reference}</button>
                    <div className="mt-0.5"><StatusBadge status={r.bookingStatus} /></div>
                  </td>
                  <td className="text-xs">
                    <div>{r.contact.phone}</div>
                    <div className="max-w-[12rem] truncate text-muted">{r.contact.email}</div>
                  </td>
                  {canEdit && (
                    <td className="whitespace-nowrap text-right">
                      <Button size="sm" variant="outline" icon={<Pencil className="size-3.5" />} onClick={() => setEditing(r)}>Edit</Button>
                      <Button size="sm" variant="ghost" icon={<XCircle className="size-3.5" />} onClick={() => cancelBooking(r)}>Cancel ticket</Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </AdminSection>
  );

  return (
    <div>
      <PageHeader title="Passenger charts" subtitle="Who holds a confirmed berth, who is on RAC and who is waitlisted, for one train run. Edits are audited." />
      <form
        className="card grid gap-3 p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          void load();
        }}
      >
        <TextInput label="Train number" inputMode="numeric" placeholder="e.g. 14109" value={trainNumber} onChange={(e) => setTrainNumber(e.target.value)} />
        <TextInput label="Start date (from the first station)" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <Button type="submit" loading={loading} icon={<Search className="size-4" />}>Show chart</Button>
      </form>

      {error && <Alert kind="error" className="mt-4">{error}</Alert>}
      {msg && <Alert kind="success" className="mt-4">{msg}</Alert>}
      {loading && !chart && <div className="mt-8 flex justify-center"><Spinner /></div>}

      {chart && (
        <>
          <div className="mt-6 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">{chart.train.number} {chart.train.name}</h2>
              <p className="text-sm text-muted">Starting {chart.startDate} · {chart.passengers.length} passenger{chart.passengers.length === 1 ? "" : "s"} on active bookings</p>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <SelectInput label="Class" value={cls} onChange={(e) => setCls(e.target.value)} options={[{ value: "", label: "All classes" }, ...classes.map((c) => ({ value: c, label: `${c} — ${TRAIN_CLASS_NAMES[c]}` }))]} />
              <TextInput label="Search" placeholder="Name, reference, phone" value={q} onChange={(e) => setQ(e.target.value)} />
              <Button variant="outline" icon={<Download className="size-4" />} onClick={exportCsv} disabled={!rows.length}>CSV</Button>
              {canEdit && <Button variant="outline" icon={<Mail className="size-4" />} onClick={() => setEmailing(true)}>Email chart</Button>}
            </div>
          </div>

          {cards.length > 0 && (
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {cards.filter((i) => !cls || i.classCode === cls).map((i) => (
                <div key={`${i.classCode}-${i.quota}`} className="card p-3 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold">{i.classCode}{i.quota === "TQ" ? " · Tatkal" : ""}</p>
                    {canEdit && i.quota === "GN" && <button className="text-xs font-semibold text-royal-700" onClick={() => setBlocking(i.classCode)}>Block berths</button>}
                  </div>
                  <p className="mt-1 text-muted">
                    <b className="text-ink">{i.booked}</b>/{i.capacity} confirmed · <b className="text-ink">{i.rac}</b> RAC · <b className="text-ink">{i.wl}</b> WL
                  </p>
                  {i.blocked > 0 && <p className="mt-1 text-xs text-amber-800"><b>{i.blocked}</b> blocked{i.blockedReason ? ` · ${i.blockedReason}` : ""}</p>}
                  {i.quota === "GN" && <p className="mt-1 text-xs text-muted">{Math.max(0, i.capacity - i.blocked - i.booked - heldTotal(i.quotaHeld))} for sale online{i.quotaHeld ? " in General" : ""}</p>}
                  {i.quota === "GN" && HELD_QUOTAS.some((q) => i.quotaHeld?.[q] || i.quotaSold?.[q]) && (
                    <p className="mt-1 text-xs text-muted">{HELD_QUOTAS.filter((q) => i.quotaHeld?.[q] || i.quotaSold?.[q]).map((q) => `${QUOTA_NAMES[q]}: ${i.quotaSold?.[q] ?? 0} sold, ${i.quotaHeld?.[q] ?? 0} left`).join(" · ")}</p>
                  )}
                  {i.freeBerths.length > 0 && <p className="mt-1 text-xs text-muted">{i.freeBerths.length} free berth{i.freeBerths.length > 1 ? "s" : ""} among those already sold</p>}
                </div>
              ))}
            </div>
          )}

          {chart.passengers.length === 0 ? (
            <div className="mt-6"><EmptyState title="No bookings yet">Nobody has booked this train for this date yet.</EmptyState></div>
          ) : (
            <>
              {table("Confirmed", cnf, "CNF")}
              {table("RAC", rac, "RAC")}
              {table("Waiting list", wl, "WL")}
            </>
          )}
        </>
      )}

      {editing && chart && (
        <EditPassenger
          row={editing}
          free={chart.inventory.find((i) => i.classCode === editing.classCode && i.quota === stockOf(editing.quota))?.freeBerths ?? []}
          others={chart.passengers.filter((p) => p.classCode === editing.classCode && p.allocation?.status === "CNF" && !(p.bookingId === editing.bookingId && p.index === editing.index))}
          onClose={() => setEditing(null)}
          onSaved={async (text) => {
            setEditing(null);
            setMsg(text);
            await load(true);
          }}
        />
      )}
      {emailing && chart && <EmailChart trainId={chart.train.id} startDate={chart.startDate} onClose={() => setEmailing(false)} onSent={(text) => { setEmailing(false); setMsg(text); }} />}
      {blocking && chart && (
        <BlockBerths
          trainId={chart.train.id}
          classCode={blocking}
          startDate={chart.startDate}
          current={cards.find((c) => c.classCode === blocking && c.quota === "GN")!}
          onClose={() => setBlocking(null)}
          onSaved={async (text) => {
            setBlocking(null);
            setMsg(text);
            await load(true);
          }}
        />
      )}
      {viewing && <BookingDetails id={viewing} onClose={() => setViewing(null)} onChanged={() => void load(true)} />}
    </div>
  );
}

function EditPassenger({ row, free, others, onClose, onSaved }: { row: ChartRow; free: Berth[]; others: ChartRow[]; onClose: () => void; onSaved: (msg: string) => void }) {
  const [name, setName] = useState(row.name);
  const [age, setAge] = useState(String(row.age));
  const [gender, setGender] = useState(row.gender);
  const [berth, setBerth] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isCnf = row.allocation?.status === "CNF";
  const berthOptions = [
    { value: "", label: "Keep current berth" },
    ...free.map((b) => ({ value: `${b.coach}|${b.berth}`, label: `${b.coach} / ${b.berth} ${b.berthType} · free` })),
    ...others
      .sort((a, b) => coachNo(a.allocation?.coach) - coachNo(b.allocation?.coach) || (a.allocation?.berth ?? 0) - (b.allocation?.berth ?? 0))
      .map((o) => ({ value: `${o.allocation!.coach}|${o.allocation!.berth}`, label: `${o.allocation!.coach} / ${o.allocation!.berth} ${o.allocation!.berthType ?? ""} · held by ${o.name}, ${o.from} → ${o.to}` })),
  ];

  const save = async () => {
    setError(null);
    const patch: Record<string, unknown> = { bookingId: row.bookingId, index: row.index, reason: reason.trim() };
    if (name.trim() !== row.name) patch.name = name.trim();
    if (Number(age) !== row.age) patch.age = Number(age);
    if (gender !== row.gender) patch.gender = gender;
    if (berth) {
      const [coach, b] = berth.split("|");
      patch.berth = { coach, berth: Number(b) };
    }
    if (Object.keys(patch).length === 3) return setError("Nothing to change.");
    if (reason.trim().length < 3) return setError("Enter a reason for the change (kept in the audit log).");
    setBusy(true);
    try {
      const r = await adminApi<{ allocation: Allocation | null }>("updateTrainPassenger", patch);
      onSaved(`Updated ${name.trim()} on ${row.reference}${patch.berth ? `: now ${r.allocation?.label}` : ""}.`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Edit passenger · ${row.reference}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Close</Button>
          <Button loading={busy} onClick={save}>Save changes</Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-muted">
          Current status <b className="text-ink">{row.allocation?.label ?? "—"}</b>
          {row.allocation?.bookingLabel && row.allocation.bookingLabel !== row.allocation.label && <> (booked as {row.allocation.bookingLabel})</>}
          {row.bookedAt && <> · booked {formatDateTimeIST(row.bookedAt)}</>}
        </p>
        <TextInput label="Name" value={name} onChange={(e) => setName(e.target.value)} />
        <div className="grid grid-cols-2 gap-3">
          <TextInput label="Age" type="number" min={1} max={120} value={age} onChange={(e) => setAge(e.target.value)} />
          <SelectInput label="Gender" value={gender} onChange={(e) => setGender(e.target.value as ChartRow["gender"])} options={[{ value: "M", label: "Male" }, { value: "F", label: "Female" }, { value: "O", label: "Other" }]} />
        </div>
        {isCnf ? (
          <>
            <SelectInput label="Berth" value={berth} onChange={(e) => setBerth(e.target.value)} options={berthOptions} />
            <p className="text-xs text-muted">Choosing a berth held by someone travelling at the same time swaps the two passengers.</p>
          </>
        ) : (
          <p className="rounded-lg bg-canvas px-3 py-2 text-xs text-muted">RAC and waitlisted passengers move up automatically, in booking order, when berths are freed.</p>
        )}
        <TextInput label="Reason (for the audit log)" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Name spelling corrected at the passenger's request" />
        {error && <Alert kind="error">{error}</Alert>}
      </div>
    </Modal>
  );
}

function BlockBerths({ trainId, classCode, startDate, current, onClose, onSaved }: { trainId: string; classCode: TrainClass; startDate: string; current: Inventory; onClose: () => void; onSaved: (msg: string) => void }) {
  const [count, setCount] = useState(String(current.blocked || ""));
  const [toDate, setToDate] = useState(startDate);
  const [reason, setReason] = useState(current.blockedReason ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const n = Number(count || 0);
    if (!Number.isInteger(n) || n < 0) return setError("Enter a whole number of berths (0 releases them all).");
    if (reason.trim().length < 3) return setError("Enter a reason (kept in the audit log).");
    setBusy(true);
    setError(null);
    try {
      const r = await adminApi<{ results: { date: string; blocked: number; requested: number }[] }>("setBlockedBerths", { trainId, classCode, fromDate: startDate, toDate, blocked: n, reason: reason.trim() });
      const short = r.results.filter((x) => x.blocked < x.requested);
      onSaved(
        `${classCode}: ${n} berth${n === 1 ? "" : "s"} blocked on ${r.results.length} run${r.results.length === 1 ? "" : "s"}.` +
          (short.length ? ` On ${short.map((x) => `${x.date} (${x.blocked})`).join(", ")} fewer were blocked because the rest are already booked.` : ""),
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={`Block berths · ${classCode}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Close</Button>
          <Button loading={busy} onClick={save}>Save</Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-muted">
          Blocked berths are held back from online sale (for staff, emergencies or counter sales) and shown nowhere as booked. Only free berths can be blocked. Counter bookings can use them, and setting a lower number releases them: RAC and waitlisted passengers get them first.
        </p>
        <p className="text-sm">Now: <b>{current.blocked}</b> blocked, <b>{current.booked}</b>/{current.capacity} confirmed.</p>
        <TextInput label="Berths to block (0 = release all)" type="number" min={0} max={current.capacity} value={count} onChange={(e) => setCount(e.target.value)} />
        <div className="grid grid-cols-2 gap-3">
          <TextInput label="From (start date)" type="date" value={startDate} disabled onChange={() => undefined} />
          <TextInput label="Until (same number every run)" type="date" min={startDate} max={addDays(startDate, 119)} value={toDate} onChange={(e) => setToDate(e.target.value)} />
        </div>
        <TextInput label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Counter quota for Bengaluru office" />
        {error && <Alert kind="error">{error}</Alert>}
      </div>
    </Modal>
  );
}

interface DeliverySetup { email: { provider: string; from: string } | null; chartEmailTo: string[] }

/** Sends the reservation chart (PDF + CSV) to operations now, and optionally each passenger's ticket or final status. */
function EmailChart({ trainId, startDate, onClose, onSent }: { trainId: string; startDate: string; onClose: () => void; onSent: (msg: string) => void }) {
  const [setup, setSetup] = useState<DeliverySetup | null>(null);
  const [to, setTo] = useState("");
  const [passengers, setPassengers] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    adminApi<DeliverySetup>("deliverySetup", {})
      .then((s) => {
        setSetup(s);
        setTo(s.chartEmailTo.join(", "));
      })
      .catch((e) => setError(errorMessage(e)));
  }, []);
  const send = async () => {
    const list = to.split(",").map((s) => s.trim()).filter(Boolean);
    if (!list.length) return setError("Enter at least one email address for the chart.");
    setBusy(true);
    setError(null);
    try {
      const r = await adminApi<{ chart: string; passengers: { sent: number; failed: number; skipped: number } | null }>("sendTrainChartEmail", { trainId, startDate, to: list, passengers });
      const chart = r.chart === "SENT" ? `Chart emailed to ${list.join(", ")}.` : r.chart === "SKIPPED" ? "No passengers are booked on this run, so there is no chart to send." : r.chart === "DISABLED" ? "Email is not set up on the server." : "The chart email failed; check the email settings on the server.";
      const pax = r.passengers ? ` Passenger emails: ${r.passengers.sent} sent${r.passengers.failed ? `, ${r.passengers.failed} failed` : ""}.` : "";
      if (r.chart === "FAILED" || r.chart === "DISABLED") setError(chart + pax);
      else onSent(chart + pax);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Email chart"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Close</Button>
          <Button loading={busy} disabled={!setup?.email} onClick={send}>Send now</Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="text-muted">The chart is emailed automatically 4 hours before departure. Use this to send it again, or before then (it shows the status at this moment).</p>
        {setup && !setup.email && <Alert kind="warning">Email is not set up on the server yet: set EMAIL_PROVIDER, EMAIL_FROM and the provider key on Render.</Alert>}
        {setup?.email && <p className="text-xs text-muted">Sending from {setup.email.from} via {setup.email.provider}.</p>}
        <TextInput label="Send the chart (PDF + CSV) to" placeholder="ops@example.com, station@example.com" value={to} onChange={(e) => setTo(e.target.value)} />
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={passengers} onChange={(e) => setPassengers(e.target.checked)} />
          <span>Also email every passenger: their final status if the chart is prepared, otherwise their ticket with the current status.</span>
        </label>
        {error && <Alert kind="error">{error}</Alert>}
      </div>
    </Modal>
  );
}
