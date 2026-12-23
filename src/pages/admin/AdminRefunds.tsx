import { useState } from "react";
import { Link } from "react-router";
import { collection, orderBy, query, where } from "@/services/store";
import { Alert, Button, DemoBadge, Money, PageHeader, Spinner, StatusBadge } from "@/components/common/ui";
import { db } from "@/services/store";
import { adminApi, errorMessage } from "@/services/api";
import { formatDateTimeIST } from "@shared";
import { useCanEdit } from "./AdminApp";
import { AdminSection, LoadMore, TableWrap, tsToMillis, usePagedQuery } from "./adminCommon";
import { BookingDetails } from "./AdminBookings";

interface Refund { mode?: string; bookingId: string; reference: string; amountPaise: number; status: string; reason: string; provider: string; paymentId?: string; refundUtr?: string; isDemo: boolean; providerRefundId?: string; createdAt?: unknown; updatedAt?: unknown }

export function AdminRefunds() {
  const canEdit = useCanEdit();
  const [status, setStatus] = useState("PENDING");
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const list = usePagedQuery<Refund>(() => query(collection(db, "refunds"), ...(status ? [where("status", "==", status)] : []), orderBy("createdAt", "desc")), [status], 25);

  const act = async (r: Refund & { id: string }, action: string, note?: string) => {
    setBusyId(r.id + action);
    setMsg(null);
    try {
      const res = await adminApi<{ status: string }>("updateRefund", { refundId: r.id, action, ...(note ? { note } : {}) });
      setMsg({ kind: "success", text: `Refund for ${r.reference} is now ${res.status}${r.isDemo ? " (pre-launch test, no money)" : ""}.` });
      await list.reload();
    } catch (e) {
      setMsg({ kind: "error", text: errorMessage(e) });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Refunds" subtitle="Refunds move PENDING → PROCESSING → SUCCESSFUL or FAILED. For UPI payments, send the refund by UPI to the customer's paying account (find it in your bank statement by the payment UTR), then record the refund's 12-digit UTR." />
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by status">
        {["PENDING", "PROCESSING", "SUCCESSFUL", "FAILED", ""].map((s) => <Button key={s} size="sm" variant={status === s ? "secondary" : "outline"} onClick={() => setStatus(s)}>{s || "All"}</Button>)}
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <AdminSection title="Refunds">
        {list.error ? <div className="p-4"><Alert kind="error">{list.error}</Alert></div> : list.loading && !list.items.length ? <Spinner /> : !list.items.length ? <p className="p-6 text-center text-sm text-muted">No refunds in this state.</p> : (
          <>
            <TableWrap>
              <table className="table-base min-w-[56rem]">
                <thead><tr><th>Booking</th><th>Created</th><th>Reason</th><th>Provider</th><th>Status</th><th className="text-right">Amount</th><th className="text-right">Actions</th></tr></thead>
                <tbody>
                  {list.items.map((r) => (
                    <tr key={r.id}>
                      <td>{r.mode === "flight" ? <Link className="font-mono text-xs font-semibold text-royal-700" to={`/admin/aviation?booking=${r.bookingId}`}>{r.reference}</Link> : <button className="font-mono text-xs font-semibold text-royal-700" onClick={() => setViewing(r.bookingId)}>{r.reference}</button>}</td>
                      <td className="whitespace-nowrap text-xs">{tsToMillis(r.createdAt) ? formatDateTimeIST(tsToMillis(r.createdAt)!) : "—"}</td>
                      <td className="text-xs">{r.reason.replace(/_/g, " ").toLowerCase()}</td>
                      <td className="text-xs">
                        {r.isDemo ? <DemoBadge label="Pre-launch test" /> : r.provider === "upi_direct" ? <>UPI · paid with UTR <span className="font-mono">{r.paymentId?.replace(/^upi_/, "") ?? "—"}</span>{r.refundUtr && <> · refund UTR <span className="font-mono">{r.refundUtr}</span></>}</> : "Razorpay"}
                      </td>
                      <td><StatusBadge status={r.status} /></td>
                      <td className="text-right"><Money paise={r.amountPaise} /></td>
                      <td className="whitespace-nowrap text-right">
                        {canEdit && r.status !== "SUCCESSFUL" && (
                          r.provider === "upi_direct" && !r.isDemo ? (
                            <div className="flex justify-end gap-1">
                              {r.status === "PENDING" && <Button size="sm" variant="outline" loading={busyId === r.id + "mark_processing"} onClick={() => act(r, "mark_processing")}>Start</Button>}
                              <Button size="sm" variant="outline" loading={busyId === r.id + "mark_successful"} onClick={() => { const utr = prompt(`Send ₹${(r.amountPaise / 100).toFixed(2)} by UPI to the customer, then enter the 12-digit UTR of that refund:`); if (utr) void act(r, "mark_successful", utr.trim()); }}>Mark sent</Button>
                              <Button size="sm" variant="ghost" loading={busyId === r.id + "mark_failed"} onClick={() => act(r, "mark_failed")}>Fail</Button>
                            </div>
                          ) : r.isDemo ? (
                            <div className="flex justify-end gap-1">
                              {r.status === "PENDING" && <Button size="sm" variant="outline" loading={busyId === r.id + "initiate"} onClick={() => act(r, "initiate")}>Start</Button>}
                              <Button size="sm" variant="outline" loading={busyId === r.id + "mark_successful"} onClick={() => act(r, "mark_successful")}>Close (no money)</Button>
                              <Button size="sm" variant="ghost" loading={busyId === r.id + "mark_failed"} onClick={() => act(r, "mark_failed")}>Fail</Button>
                            </div>
                          ) : (
                            <div className="flex justify-end gap-1">
                              {(r.status === "PENDING" || r.status === "FAILED") && <Button size="sm" variant="outline" loading={busyId === r.id + "initiate"} onClick={() => confirm(`Initiate a real refund of ₹${(r.amountPaise / 100).toFixed(2)} via Razorpay?`) && act(r, "initiate")}>Initiate refund</Button>}
                              {r.status === "PROCESSING" && <Button size="sm" variant="outline" loading={busyId === r.id + "sync"} onClick={() => act(r, "sync")}>Check status</Button>}
                            </div>
                          )
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <LoadMore hasMore={list.hasMore} loading={list.loading} onClick={() => void list.loadMore()} />
          </>
        )}
      </AdminSection>
      {viewing && <BookingDetails id={viewing} onClose={() => setViewing(null)} onChanged={() => void list.reload()} />}
    </div>
  );
}
