import { useState } from "react";
import { collection, orderBy, query, where } from "firebase/firestore";
import { Alert, Button, Modal, PageHeader, SelectInput, Spinner, StatusBadge } from "@/components/common/ui";
import { db } from "@/firebase/config";
import { adminApi, errorMessage } from "@/services/api";
import { formatDateTimeIST } from "@shared";
import { AdminSection, LoadMore, TableWrap, tsToMillis, usePagedQuery } from "./adminCommon";

interface Ticket { uid: string; email: string; subject: string; message: string; category: string; bookingReference?: string; status: string; createdAt?: unknown; replies?: { by: string; message: string; at: number }[] }

export function AdminSupport() {
  const [status, setStatus] = useState("OPEN");
  const [open, setOpen] = useState<(Ticket & { id: string }) | null>(null);
  const list = usePagedQuery<Ticket>(() => query(collection(db, "supportTickets"), ...(status ? [where("status", "==", status)] : []), orderBy("createdAt", "desc")), [status], 25);
  return (
    <div className="space-y-4">
      <PageHeader title="Support tickets" subtitle="Requests raised by customers from the Help page. Replies are delivered as in-app notifications." />
      <div className="flex flex-wrap gap-2">{["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED", ""].map((s) => <Button key={s} size="sm" variant={status === s ? "secondary" : "outline"} onClick={() => setStatus(s)}>{s ? s.replace("_", " ") : "All"}</Button>)}</div>
      <AdminSection title="Tickets">
        {list.error ? <div className="p-4"><Alert kind="error">{list.error}</Alert></div> : list.loading && !list.items.length ? <Spinner /> : !list.items.length ? <p className="p-6 text-center text-sm text-muted">No tickets.</p> : (
          <>
            <TableWrap>
              <table className="table-base min-w-[48rem]">
                <thead><tr><th>Raised</th><th>Customer</th><th>Topic</th><th>Subject</th><th>Booking</th><th>Status</th><th /></tr></thead>
                <tbody>{list.items.map((t) => (
                  <tr key={t.id}>
                    <td className="whitespace-nowrap text-xs">{tsToMillis(t.createdAt) ? formatDateTimeIST(tsToMillis(t.createdAt)!) : "—"}</td>
                    <td className="text-xs">{t.email}</td>
                    <td className="capitalize">{t.category}</td>
                    <td className="max-w-xs truncate">{t.subject}</td>
                    <td className="font-mono text-xs">{t.bookingReference || "—"}</td>
                    <td><StatusBadge status={t.status} /></td>
                    <td><Button size="sm" variant="ghost" onClick={() => setOpen(t)}>Open</Button></td>
                  </tr>
                ))}</tbody>
              </table>
            </TableWrap>
            <LoadMore hasMore={list.hasMore} loading={list.loading} onClick={() => void list.loadMore()} />
          </>
        )}
      </AdminSection>
      {open && <TicketDialog ticket={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void list.reload(); }} />}
    </div>
  );
}

function TicketDialog({ ticket, onClose, onSaved }: { ticket: Ticket & { id: string }; onClose: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState(ticket.status === "OPEN" ? "IN_PROGRESS" : ticket.status);
  const [reply, setReply] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setError(null);
    try { await adminApi("updateSupportTicket", { ticketId: ticket.id, status, reply: reply.trim() || undefined }); onSaved(); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open size="lg" onClose={onClose} title={ticket.subject} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Update ticket</Button></>}>
      <div className="space-y-3 text-sm">
        <p className="text-muted">{ticket.email} · {ticket.category}{ticket.bookingReference ? ` · ${ticket.bookingReference}` : ""}</p>
        <p className="whitespace-pre-line rounded-lg bg-canvas p-3">{ticket.message}</p>
        {ticket.replies?.map((r, i) => <p key={i} className="rounded-lg border border-line p-3"><span className="block text-xs text-muted">Support · {formatDateTimeIST(r.at)}</span>{r.message}</p>)}
        <div><label htmlFor="reply" className="label">Reply to customer (optional)</label><textarea id="reply" className="input min-h-24" maxLength={2000} value={reply} onChange={(e) => setReply(e.target.value)} /></div>
        <SelectInput label="Status" value={status} onChange={(e) => setStatus(e.target.value)} options={["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"].map((s) => ({ value: s, label: s.replace("_", " ") }))} />
        {error && <Alert kind="error">{error}</Alert>}
      </div>
    </Modal>
  );
}
