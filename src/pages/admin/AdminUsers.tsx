import { useEffect, useState } from "react";
import { collection, getDocs, limit, orderBy, query, where } from "firebase/firestore";
import { Eye, Search, ShieldCheck } from "lucide-react";
import { Alert, Badge, Button, Modal, Money, PageHeader, SelectInput, Spinner, StatusBadge, TextInput } from "@/components/common/ui";
import { db } from "@/firebase/config";
import { useAuth } from "@/contexts/AuthContext";
import { adminApi, errorMessage } from "@/services/api";
import type { Booking } from "@/services/bookings";
import { bookingTitle } from "@/utils/bookingText";
import { formatDateTimeIST, type AdminRole } from "@shared";
import { useCanEdit } from "./AdminApp";
import { AdminSection, LoadMore, TableWrap, tsToMillis, usePagedQuery } from "./adminCommon";

interface UserDoc { uid: string; fullName: string; email: string | null; phone: string | null; role: AdminRole | null; disabled: boolean; emailVerified?: boolean; createdAt?: unknown; lastLoginAt?: unknown }
const ROLE_LABEL: Record<string, string> = { super_admin: "Super Admin", ops_admin: "Operations Admin", support: "Support Agent" };

export function AdminUsers() {
  const { role } = useAuth();
  const [search, setSearch] = useState("");
  const [email, setEmail] = useState("");
  const [viewing, setViewing] = useState<(UserDoc & { id: string }) | null>(null);
  const [grantOpen, setGrantOpen] = useState(false);
  const list = usePagedQuery<UserDoc>(() => (email ? query(collection(db, "users"), where("email", "==", email)) : query(collection(db, "users"), orderBy("createdAt", "desc"))), [email], 25);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Users"
        subtitle="Registered customers and staff. Passwords are never stored or shown — authentication is handled by Firebase Authentication."
        actions={role === "super_admin" && <Button variant="secondary" icon={<ShieldCheck className="size-4" />} onClick={() => setGrantOpen(true)}>Grant role by email</Button>}
      />
      <form className="card flex items-end gap-2 p-4" onSubmit={(e) => { e.preventDefault(); setEmail(search.trim().toLowerCase()); }}>
        <div className="flex-1"><TextInput label="Find by exact email" type="email" value={search} onChange={(e) => { setSearch(e.target.value); if (!e.target.value) setEmail(""); }} /></div>
        <Button type="submit" variant="outline" icon={<Search className="size-4" />}>Search</Button>
      </form>
      <AdminSection title="Users">
        {list.error ? <div className="p-4"><Alert kind="error">{list.error}</Alert></div> : list.loading && !list.items.length ? <Spinner /> : !list.items.length ? <p className="p-6 text-center text-sm text-muted">No users found.</p> : (
          <>
            <TableWrap>
              <table className="table-base min-w-[52rem]">
                <thead><tr><th>Name</th><th>Email</th><th>Mobile</th><th>Joined</th><th>Role</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {list.items.map((u) => (
                    <tr key={u.id}>
                      <td className="font-medium">{u.fullName || "—"}</td>
                      <td className="text-xs">{u.email} {u.emailVerified === false && <Badge tone="amber">unverified</Badge>}</td>
                      <td className="text-xs">{u.phone ?? "—"}</td>
                      <td className="whitespace-nowrap text-xs">{tsToMillis(u.createdAt) ? formatDateTimeIST(tsToMillis(u.createdAt)!) : "—"}</td>
                      <td>{u.role ? <Badge tone="navy">{ROLE_LABEL[u.role]}</Badge> : <span className="text-xs text-muted">Customer</span>}</td>
                      <td><StatusBadge status={u.disabled ? "FAILED" : "AVAILABLE"} label={u.disabled ? "Blocked" : "Active"} /></td>
                      <td><Button size="sm" variant="ghost" icon={<Eye className="size-4" />} onClick={() => setViewing(u)}>Manage</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <LoadMore hasMore={list.hasMore} loading={list.loading} onClick={() => void list.loadMore()} />
          </>
        )}
      </AdminSection>
      {viewing && <UserPanel user={viewing} onClose={() => setViewing(null)} onChanged={() => void list.reload()} />}
      {grantOpen && <GrantRole onClose={() => setGrantOpen(false)} onDone={() => void list.reload()} />}
    </div>
  );
}

function UserPanel({ user, onClose, onChanged }: { user: UserDoc & { id: string }; onClose: () => void; onChanged: () => void }) {
  const { role, user: me } = useAuth();
  const canEdit = useCanEdit();
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [newRole, setNewRole] = useState<string>(user.role ?? "");
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const isSelf = me?.uid === user.id;

  useEffect(() => {
    getDocs(query(collection(db, "bookings"), where("uid", "==", user.id), orderBy("createdAt", "desc"), limit(20)))
      .then((s) => setBookings(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Booking, "id">) }))))
      .catch((e) => setMsg({ kind: "error", text: errorMessage(e) }));
  }, [user.id]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true); setMsg(null);
    try { await fn(); setMsg({ kind: "success", text: ok }); onChanged(); } catch (e) { setMsg({ kind: "error", text: errorMessage(e) }); } finally { setBusy(false); }
  };

  return (
    <Modal open size="lg" onClose={onClose} title={user.fullName || user.email || "User"}>
      <div className="space-y-4 text-sm">
        <p className="text-muted">{user.email} · {user.phone ?? "no mobile"} · UID <span className="font-mono text-xs">{user.id}</span></p>
        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
        {role === "super_admin" && !isSelf && (
          <div className="flex flex-wrap items-end gap-2 rounded-lg border border-line p-3">
            <div className="min-w-48 flex-1"><SelectInput label="Administrator role" value={newRole} onChange={(e) => setNewRole(e.target.value)} options={[{ value: "", label: "None (customer)" }, { value: "support", label: "Support Agent" }, { value: "ops_admin", label: "Operations Admin" }, { value: "super_admin", label: "Super Admin" }]} /></div>
            <Button loading={busy} disabled={newRole === (user.role ?? "")} onClick={() => run(() => adminApi("setUserRole", { uid: user.id, role: newRole || null }), "Role updated. It takes effect the next time the user's session refreshes (within an hour, or on next sign-in).")}>Save role</Button>
          </div>
        )}
        {canEdit && !isSelf && (
          <div className="flex flex-wrap items-end gap-2 rounded-lg border border-line p-3">
            <div className="min-w-48 flex-1"><TextInput label={user.disabled ? "Reason for unblocking" : "Reason for blocking (audited)"} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
            <Button variant={user.disabled ? "outline" : "danger"} loading={busy} disabled={reason.trim().length < 3} onClick={() => run(() => adminApi("setUserDisabled", { uid: user.id, disabled: !user.disabled, reason }), user.disabled ? "Account unblocked." : "Account blocked from Surya Travels bookings.")}>{user.disabled ? "Unblock" : "Block account"}</Button>
            <p className="w-full text-xs text-muted">Blocking stops this person from booking on Surya Travels. It does not delete their data or their sign-in account.</p>
          </div>
        )}
        <div>
          <h3 className="mb-2 font-semibold">Recent bookings</h3>
          {!bookings ? <Spinner /> : !bookings.length ? <p className="text-muted">No bookings.</p> : (
            <table className="table-base">
              <thead><tr><th>Reference</th><th>Journey</th><th>Status</th><th className="text-right">Amount</th></tr></thead>
              <tbody>{bookings.map((b) => <tr key={b.id}><td className="font-mono text-xs">{b.reference}</td><td className="text-xs">{bookingTitle(b)}</td><td><StatusBadge status={b.status} /></td><td className="text-right"><Money paise={b.fare.totalPaise} /></td></tr>)}</tbody>
            </table>
          )}
        </div>
      </div>
    </Modal>
  );
}

function GrantRole({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("support");
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setMsg(null);
    try { await adminApi("setUserRole", { email: email.trim(), role: role || null }); setMsg({ kind: "success", text: "Role saved." }); onDone(); } catch (e) { setMsg({ kind: "error", text: errorMessage(e) }); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Grant or revoke an administrator role" footer={<><Button variant="outline" onClick={onClose}>Close</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="space-y-3 text-sm">
        <p className="text-muted">The person must already have a Surya Travels account. Roles are stored as server-side custom claims and every change is audited.</p>
        <TextInput label="Account email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <SelectInput label="Role" value={role} onChange={(e) => setRole(e.target.value)} options={[{ value: "support", label: "Support Agent" }, { value: "ops_admin", label: "Operations Admin" }, { value: "super_admin", label: "Super Admin" }, { value: "", label: "Revoke all admin access" }]} />
        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      </div>
    </Modal>
  );
}
