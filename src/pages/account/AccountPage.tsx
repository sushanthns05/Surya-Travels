import { lazy, Suspense, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { collection, doc, getDoc, getDocs, limit, orderBy, query, updateDoc, deleteDoc } from "@/services/store";
import { updatePassword, EmailAuthProvider, reauthenticateWithCredential } from "firebase/auth";
import { Bell, Bus, CreditCard, Download, KeyRound, LayoutGrid, Pencil, Plane, Plus, Ticket, Train, Trash2, User, Users, History, Ban } from "lucide-react";
import { Alert, Button, DemoBadge, EmptyState, Modal, Money, PageHeader, SelectInput, Spinner, StatusBadge, TextInput } from "@/components/common/ui";
import { PushAlerts } from "@/components/common/PushAlerts";
import { useAuth } from "@/contexts/AuthContext";
import { useAsync } from "@/hooks/useAsync";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { db } from "@/services/store";
import { listMyBookings, listMyPayments, type Booking } from "@/services/bookings";
import { addSavedPassenger, deleteSavedPassenger, listSavedPassengers, updateSavedPassenger, type SavedPassenger } from "@/services/savedPassengers";
import { authErrorMessage } from "@/services/authErrors";
import { downloadTicketPdf } from "@/utils/ticketPdf";
import { useResume } from "@/app/newRelease";
import { bookingTitle, GENDER_LABEL } from "@/utils/bookingText";
import { getPublicSettings } from "@/services/content";
import { nameSchema, normalizeIndianPhone, INDIAN_MOBILE_RE, passengerSchema, zodFieldErrors, formatDateTimeIST } from "@shared";
import { clsx } from "clsx";

const MyFlights = lazy(() => import("@/pages/flights/BookingPages").then((m) => ({ default: m.MyFlights })));

const TABS = [
  { key: "overview", label: "Overview", icon: LayoutGrid },
  { key: "bookings", label: "Upcoming journeys", icon: Ticket },
  { key: "past", label: "Past journeys", icon: History },
  { key: "cancelled", label: "Cancelled", icon: Ban },
  { key: "flights", label: "My flights", icon: Plane },
  { key: "profile", label: "Profile", icon: User },
  { key: "passengers", label: "Saved passengers", icon: Users },
  { key: "notifications", label: "Notifications", icon: Bell },
  { key: "payments", label: "Payment history", icon: CreditCard },
  { key: "security", label: "Security", icon: KeyRound },
] as const;
type TabKey = (typeof TABS)[number]["key"];

export function AccountPage() {
  const { tab = "overview" } = useParams();
  const active = (TABS.some((t) => t.key === tab) ? tab : "overview") as TabKey;
  const navigate = useNavigate();
  const { user } = useAuth();
  useDocumentTitle("My account");
  const bookings = useAsync(() => listMyBookings(user!.uid), [user?.uid]);

  const groups = useMemo(() => {
    const now = Date.now();
    const all = bookings.data ?? [];
    return {
      upcoming: all.filter((b) => (b.status === "CONFIRMED" || b.status === "PENDING_PAYMENT") && b.journey.departureEpoch > now),
      past: all.filter((b) => b.status === "CONFIRMED" && b.journey.departureEpoch <= now),
      cancelled: all.filter((b) => b.status === "CANCELLED" || b.status === "EXPIRED" || b.status === "FAILED"),
      all,
    };
  }, [bookings.data]);

  return (
    <div className="container-page py-8">
      <PageHeader title="My account" subtitle={user?.email} />
      <div className="grid gap-6 lg:grid-cols-[15rem_1fr]">
        <nav aria-label="Account sections" className="-mx-4 flex gap-1 overflow-x-auto px-4 lg:mx-0 lg:flex-col lg:px-0">
          {TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => navigate(`/account/${t.key === "overview" ? "" : t.key}`)}
              aria-current={active === t.key ? "page" : undefined}
              className={clsx("flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium", active === t.key ? "bg-navy-900 text-white" : "text-ink hover:bg-white")}
            >
              <t.icon className="size-4" aria-hidden /> {t.label}
            </button>
          ))}
        </nav>
        <div className="min-w-0">
          {bookings.loading && ["overview", "bookings", "past", "cancelled"].includes(active) ? (
            <Spinner label="Loading your bookings" />
          ) : bookings.error && ["overview", "bookings", "past", "cancelled"].includes(active) ? (
            <Alert kind="error">{bookings.error}</Alert>
          ) : active === "overview" ? (
            <Overview groups={groups} />
          ) : active === "bookings" ? (
            <BookingList list={groups.upcoming} empty="No upcoming journeys." />
          ) : active === "past" ? (
            <BookingList list={groups.past} empty="No past journeys yet." />
          ) : active === "cancelled" ? (
            <BookingList list={groups.cancelled} empty="No cancelled or expired bookings." />
          ) : active === "flights" ? (
            <Suspense fallback={<Spinner label="Loading your flights" />}><MyFlights /></Suspense>
          ) : active === "profile" ? (
            <ProfileTab />
          ) : active === "passengers" ? (
            <SavedPassengersTab />
          ) : active === "notifications" ? (
            <><PushAlerts className="mb-4" /><NotificationsTab /></>
          ) : active === "payments" ? (
            <PaymentsTab />
          ) : (
            <SecurityTab />
          )}
        </div>
      </div>
    </div>
  );
}

function Overview({ groups }: { groups: { upcoming: Booking[]; past: Booking[]; cancelled: Booking[]; all: Booking[] } }) {
  const next = [...groups.upcoming].filter((b) => b.status === "CONFIRMED").sort((a, b) => a.journey.departureEpoch - b.journey.departureEpoch)[0];
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        {[
          ["Upcoming", groups.upcoming.length],
          ["Completed", groups.past.length],
          ["Cancelled / expired", groups.cancelled.length],
        ].map(([l, v]) => (
          <div key={l} className="card p-4"><p className="text-sm text-muted">{l}</p><p className="mt-1 text-2xl font-bold">{v}</p></div>
        ))}
      </div>
      <div>
        <h2 className="mb-3 font-semibold">Next journey</h2>
        {next ? <BookingRow b={next} /> : <EmptyState icon={<Ticket className="size-6" />} title="No confirmed upcoming journeys" action={<div className="flex gap-2"><Link to="/trains"><Button variant="outline" icon={<Train className="size-4" />}>Book a train</Button></Link><Link to="/buses"><Button icon={<Bus className="size-4" />}>Book a bus</Button></Link></div>} />}
      </div>
    </div>
  );
}

function BookingList({ list, empty }: { list: Booking[]; empty: string }) {
  if (!list.length) return <EmptyState icon={<Ticket className="size-6" />} title={empty} action={<Link to="/"><Button>Plan a journey</Button></Link>} />;
  return <div className="space-y-3">{list.map((b) => <BookingRow key={b.id} b={b} />)}</div>;
}

function BookingRow({ b }: { b: Booking }) {
  const [busy, setBusy] = useState(false);
  const { data: settings } = useAsync(getPublicSettings, []);
  useResume(!!settings, (what) => (what === `ticket:${b.id}` ? void downloadTicketPdf(b, { email: settings!.support.email, phone: settings!.support.phone }) : false));
  return (
    <article className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          {b.mode === "train" ? <Train className="size-4 text-muted" /> : <Bus className="size-4 text-muted" />}
          <span className="font-mono text-sm font-bold">{b.reference}</span>
          {b.pnr && <span className="rounded bg-navy-900/5 px-1.5 py-0.5 font-mono text-xs">PNR {b.pnr}</span>}
          <StatusBadge status={b.status} />
          {b.refund && <StatusBadge status={b.refund.status} label={`Refund ${b.refund.status.toLowerCase()}`} />}
          {b.isDemo && <DemoBadge />}
        </div>
        <p className="mt-1 truncate text-sm font-medium">{bookingTitle(b)}</p>
        <p className="text-xs text-muted">Departs {b.journey.departure} · {b.passengers.length} passenger(s) · <Money paise={b.fare.totalPaise} /></p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {b.status === "CONFIRMED" && b.mode === "bus" && b.journey.busId && (
          <Link to={`/tracking/buses/${encodeURIComponent(String(b.journey.busId))}/${encodeURIComponent(b.journey.journeyDate)}`}>
            <Button size="sm" variant="outline">Track Bus</Button>
          </Link>
        )}
        {b.status === "CONFIRMED" && b.mode === "train" && b.journey.trainNumber && (
          <Link to={`/tracking/trains/${encodeURIComponent(String(b.journey.trainNumber))}/${encodeURIComponent(String(b.journey.startDate ?? b.journey.journeyDate))}`}>
            <Button size="sm" variant="outline">Track Train</Button>
          </Link>
        )}
        {b.status === "PENDING_PAYMENT" && <Link to={`/payment/${b.id}`}><Button size="sm">Pay now</Button></Link>}
        {b.status === "CONFIRMED" && (
          <Button size="sm" variant="outline" loading={busy} icon={<Download className="size-4" />} onClick={async () => { setBusy(true); try { await downloadTicketPdf(b, settings ? { email: settings.support.email, phone: settings.support.phone } : null); } finally { setBusy(false); } }}>
            Ticket
          </Button>
        )}
        <Link to={`/booking/confirmation/${b.id}`}><Button size="sm" variant="outline">View{b.status === "CONFIRMED" && b.journey.departureEpoch > Date.now() ? " / cancel" : ""}</Button></Link>
      </div>
    </article>
  );
}

function ProfileTab() {
  const { user } = useAuth();
  const [form, setForm] = useState({ fullName: "", phone: "" });
  const [loaded, setLoaded] = useState(false);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getDoc(doc(db, "users", user!.uid)).then((s) => {
      const d = s.data();
      setForm({ fullName: d?.fullName ?? user!.displayName ?? "", phone: d?.phone ?? "" });
      setLoaded(true);
    });
  }, [user]);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    const phone = form.phone ? normalizeIndianPhone(form.phone) : null;
    if (!nameSchema.safeParse(form.fullName).success) return setMsg({ kind: "error", text: "Enter a valid name (letters and spaces)." });
    if (phone && !INDIAN_MOBILE_RE.test(phone)) return setMsg({ kind: "error", text: "Enter a valid 10-digit Indian mobile number." });
    setBusy(true);
    try {
      await updateDoc(doc(db, "users", user!.uid), { fullName: form.fullName.trim(), phone });
      setMsg({ kind: "success", text: "Profile updated." });
    } catch {
      setMsg({ kind: "error", text: "Could not update your profile. Please try again." });
    } finally {
      setBusy(false);
    }
  };
  if (!loaded) return <Spinner />;
  return (
    <form onSubmit={save} className="card max-w-xl space-y-4 p-5" noValidate>
      <h2 className="font-semibold">Profile</h2>
      <TextInput label="Full name" value={form.fullName} onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))} />
      <TextInput label="Email" value={user?.email ?? ""} disabled hint="Email is managed by your sign-in method." />
      <TextInput label="Mobile number" type="tel" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <Button type="submit" loading={busy}>Save changes</Button>
    </form>
  );
}

function SavedPassengersTab() {
  const { user } = useAuth();
  const list = useAsync(() => listSavedPassengers(user!.uid), [user?.uid]);
  const [editing, setEditing] = useState<SavedPassenger | "new" | null>(null);
  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-semibold">Saved passengers</h2>
        <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>Add passenger</Button>
      </div>
      {list.loading ? <Spinner /> : !list.data?.length ? (
        <EmptyState icon={<Users className="size-6" />} title="No saved passengers">Save frequent travellers to fill booking forms faster.</EmptyState>
      ) : (
        <div className="card divide-y divide-line">
          {list.data.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div><p className="font-medium">{p.name}</p><p className="text-xs text-muted">{p.age} yrs · {GENDER_LABEL[p.gender]} · {p.nationality ?? "Indian"}</p></div>
              <div className="flex gap-1">
                <button className="rounded p-2 hover:bg-canvas" aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}><Pencil className="size-4" /></button>
                <button className="rounded p-2 text-red-700 hover:bg-red-50" aria-label={`Delete ${p.name}`} onClick={async () => { if (confirm(`Remove ${p.name} from saved passengers?`)) { await deleteSavedPassenger(user!.uid, p.id); void list.reload(); } }}><Trash2 className="size-4" /></button>
              </div>
            </div>
          ))}
        </div>
      )}
      {editing && <PassengerEditor initial={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void list.reload(); }} />}
    </div>
  );
}

function PassengerEditor({ initial, onClose, onSaved }: { initial: SavedPassenger | null; onClose: () => void; onSaved: () => void }) {
  const { user } = useAuth();
  const [p, setP] = useState({ name: initial?.name ?? "", age: String(initial?.age ?? ""), gender: initial?.gender ?? "", nationality: initial?.nationality ?? "Indian", berthPreference: initial?.berthPreference ?? "NO_PREF" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const r = passengerSchema.safeParse({ ...p, age: Number(p.age) });
    if (!r.success) return setErrors(zodFieldErrors(r.error));
    setBusy(true);
    try {
      const data = { name: r.data.name, age: r.data.age, gender: r.data.gender, nationality: r.data.nationality, berthPreference: r.data.berthPreference };
      if (initial) await updateSavedPassenger(user!.uid, initial.id, data);
      else await addSavedPassenger(user!.uid, data);
      onSaved();
    } catch {
      setErrors({ _form: "Could not save. Please try again." });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={initial ? "Edit passenger" : "Add passenger"} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><TextInput label="Full name" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} error={errors.name} /></div>
        <TextInput label="Age" type="number" value={p.age} onChange={(e) => setP({ ...p, age: e.target.value })} error={errors.age} />
        <SelectInput label="Gender" value={p.gender} onChange={(e) => setP({ ...p, gender: e.target.value as never })} error={errors.gender} options={[{ value: "", label: "Select" }, { value: "F", label: "Female" }, { value: "M", label: "Male" }, { value: "O", label: "Other" }]} />
        <TextInput label="Nationality" value={p.nationality} onChange={(e) => setP({ ...p, nationality: e.target.value })} error={errors.nationality} />
        {errors._form && <div className="sm:col-span-2"><Alert kind="error">{errors._form}</Alert></div>}
      </div>
    </Modal>
  );
}

interface Notification { id: string; title: string; body: string; read: boolean; type: string; bookingId?: string | null; createdAt?: { toMillis(): number } }

function NotificationsTab() {
  const { user } = useAuth();
  const list = useAsync(async () => {
    const snap = await getDocs(query(collection(db, "users", user!.uid, "notifications"), orderBy("createdAt", "desc"), limit(50)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Notification, "id">) }));
  }, [user?.uid]);
  const markRead = async (n: Notification) => {
    if (!n.read) await updateDoc(doc(db, "users", user!.uid, "notifications", n.id), { read: true });
    list.setData((l) => l?.map((x) => (x.id === n.id ? { ...x, read: true } : x)) ?? null);
  };
  if (list.loading) return <Spinner />;
  if (!list.data?.length) return <EmptyState icon={<Bell className="size-6" />} title="No notifications yet">Booking, payment and refund updates will appear here.</EmptyState>;
  return (
    <div className="card divide-y divide-line">
      {list.data.map((n) => (
        <div key={n.id} className={clsx("flex gap-3 px-4 py-3", !n.read && "bg-royal-50/40")}>
          <span className={clsx("mt-1.5 size-2 shrink-0 rounded-full", n.read ? "bg-line" : "bg-royal-600")} aria-label={n.read ? "Read" : "Unread"} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{n.title}</p>
            <p className="text-sm text-muted">{n.body}</p>
            <p className="mt-1 text-xs text-muted">{n.createdAt ? formatDateTimeIST(n.createdAt.toMillis()) : ""}</p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1 text-xs">
            {n.bookingId && <Link to={`/booking/confirmation/${n.bookingId}`} className="font-semibold text-royal-700" onClick={() => void markRead(n)}>View</Link>}
            {!n.read && <button className="text-muted hover:text-ink" onClick={() => void markRead(n)}>Mark read</button>}
            <button className="text-muted hover:text-red-700" aria-label="Delete notification" onClick={async () => { await deleteDoc(doc(db, "users", user!.uid, "notifications", n.id)); list.setData((l) => l?.filter((x) => x.id !== n.id) ?? null); }}><Trash2 className="size-3.5" /></button>
          </div>
        </div>
      ))}
    </div>
  );
}

function PaymentsTab() {
  const { user } = useAuth();
  const list = useAsync(() => listMyPayments(user!.uid), [user?.uid]);
  if (list.loading) return <Spinner />;
  if (list.error) return <Alert kind="error">{list.error}</Alert>;
  if (!list.data?.length) return <EmptyState icon={<CreditCard className="size-6" />} title="No payments yet" />;
  return (
    <div className="card overflow-x-auto">
      <table className="table-base min-w-[36rem]">
        <thead><tr><th>Date</th><th>Booking</th><th>Method</th><th>Status</th><th className="text-right">Amount</th></tr></thead>
        <tbody>
          {list.data.map((p) => (
            <tr key={p.id}>
              <td className="whitespace-nowrap">{p.createdAt ? formatDateTimeIST(p.createdAt.toMillis()) : "—"}</td>
              <td><Link className="font-mono text-royal-700" to={p.mode === "flight" ? `/flights/booking/${p.bookingId}` : `/booking/confirmation/${p.bookingId}`}>{p.reference}</Link></td>
              <td>{p.provider === "upi_direct" ? "UPI" : p.provider === "razorpay" ? "Razorpay" : p.provider === "demo" ? <DemoBadge label="Test payment" /> : p.provider}</td>
              <td><StatusBadge status={p.status.startsWith("CAPTURED") ? "PAID" : p.status} label={p.status.replace(/_/g, " ")} /></td>
              <td className="text-right"><Money paise={p.amountPaise} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SecurityTab() {
  const { user, logout } = useAuth();
  const isPassword = user?.providerData.some((p) => p.providerId === "password");
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const change = async (e: FormEvent) => {
    e.preventDefault();
    if (next.length < 8 || !/[A-Za-z]/.test(next) || !/\d/.test(next)) return setMsg({ kind: "error", text: "New password must be 8+ characters with a letter and a number." });
    setBusy(true);
    try {
      await reauthenticateWithCredential(user!, EmailAuthProvider.credential(user!.email!, cur));
      await updatePassword(user!, next);
      setCur("");
      setNext("");
      setMsg({ kind: "success", text: "Password updated." });
    } catch (err) {
      setMsg({ kind: "error", text: authErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="max-w-xl space-y-4">
      <div className="card p-5 text-sm">
        <h2 className="font-semibold">Sign-in</h2>
        <p className="mt-2 text-muted">Signed in as <b className="text-ink">{user?.email}</b> via {user?.providerData.map((p) => (p.providerId === "password" ? "email & password" : p.providerId === "google.com" ? "Google" : p.providerId)).join(", ")}.</p>
        <p className="mt-1 text-muted">Email verified: <b className="text-ink">{user?.emailVerified ? "Yes" : "No"}</b></p>
        <Button className="mt-4" variant="outline" onClick={() => void logout()}>Sign out</Button>
      </div>
      {isPassword && (
        <form onSubmit={change} className="card space-y-3 p-5" noValidate>
          <h2 className="font-semibold">Change password</h2>
          <TextInput label="Current password" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
          <TextInput label="New password" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
          {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
          <Button type="submit" loading={busy}>Update password</Button>
        </form>
      )}
    </div>
  );
}
