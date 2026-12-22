import { useState } from "react";
import { Alert, Badge, Button, PageHeader, Spinner, StatusBadge, TextInput } from "@/components/common/ui";
import { useAsync } from "@/hooks/useAsync";
import { adminApi, errorMessage } from "@/services/api";
import { CLAIM_REASON_LABELS, formatDateTimeIST, formatINR, type ClaimReason, type ClaimStatus } from "@shared";
import { useCanEdit } from "./AdminApp";
import { BookingDetails } from "./AdminBookings";

interface Claim {
  id: string; bookingId: string; reference: string; pnr: string | null; reason: ClaimReason; passengerNames: string[]; details: string; status: ClaimStatus; journey: string; departureEpoch: number;
  evidence: { trainCancelled: boolean; delayMinutes: number }; suggestedPaise: number; maxPaise: number; createdAtMs: number; decidedAt: number | null; refundPaise: number | null; note: string | null;
}
const FILTERS: [ClaimStatus, string][] = [["PENDING", "To decide"], ["APPROVED", "Approved"], ["REJECTED", "Rejected"], ["WITHDRAWN", "Withdrawn"], ["CLOSED", "Closed"]];

/** Refund claims from customers: approve with an amount (which cancels those passengers and opens a refund) or reject. */
export function AdminClaims() {
  const canEdit = useCanEdit();
  const [status, setStatus] = useState<ClaimStatus>("PENDING");
  const { data, loading, error, refresh } = useAsync(() => adminApi<{ claims: Claim[]; total: number }>("listRefundClaims", { status }), [status]);
  const [msg, setMsg] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <PageHeader title="Refund claims" subtitle="Customers claim a refund for a cancelled train, a long delay or not travelling. Approving a claim takes those passengers off the ticket and opens a refund in Refunds, where the money is sent. Every decision is audited." />
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by status">
        {FILTERS.map(([s, label]) => <Button key={s} size="sm" variant={status === s ? "secondary" : "outline"} onClick={() => { setMsg(null); setStatus(s); }}>{label}</Button>)}
      </div>
      {msg && <Alert kind="success">{msg}</Alert>}
      {error ? <Alert kind="error">{error}</Alert> : loading && !data ? <Spinner /> : !data?.claims.length ? <p className="card p-6 text-center text-sm text-muted">No claims here.</p> : (
        <ul className="space-y-3">
          {data.claims.map((c) => <ClaimCard key={c.id} c={c} canEdit={canEdit} onView={() => setViewing(c.bookingId)} onDone={(text) => { setMsg(text); void refresh(); }} />)}
        </ul>
      )}
      {viewing && <BookingDetails id={viewing} onClose={() => setViewing(null)} onChanged={() => void refresh()} />}
    </div>
  );
}

function ClaimCard({ c, canEdit, onView, onDone }: { c: Claim; canEdit: boolean; onView: () => void; onDone: (msg: string) => void }) {
  const [amount, setAmount] = useState(c.suggestedPaise ? (c.suggestedPaise / 100).toFixed(2) : "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const paise = Math.round(Number(amount) * 100);
  const decide = async (decision: "approve" | "reject") => {
    setBusy(decision);
    setError(null);
    try {
      await adminApi("decideRefundClaim", { claimId: c.id, decision, ...(decision === "approve" ? { amountPaise: paise } : {}), ...(note.trim() ? { note: note.trim() } : {}) });
      onDone(decision === "approve" ? `Claim approved for ${c.reference}. A refund of ${formatINR(paise)} is waiting in Refunds.` : `Claim rejected for ${c.reference}. The customer has been told.`);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(null);
    }
  };
  return (
    <li className="card p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <button className="font-mono text-xs font-semibold text-royal-700" onClick={onView}>{c.reference}</button>
        <StatusBadge status={c.status} />
        <b>{CLAIM_REASON_LABELS[c.reason]}</b>
        <span className="text-xs text-muted sm:ml-auto">Claimed {formatDateTimeIST(c.createdAtMs)}</span>
      </div>
      <p className="mt-2 text-muted">{c.journey}</p>
      <p className="mt-1">Did not travel: <b>{c.passengerNames.join(", ")}</b></p>
      <p className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-canvas p-3">{c.details}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted">Our records when claimed:</span>
        <Badge tone={c.evidence.trainCancelled ? "amber" : "neutral"}>{c.evidence.trainCancelled ? "Train cancelled" : "Train not cancelled"}</Badge>
        <Badge tone={c.evidence.delayMinutes ? "amber" : "neutral"}>{c.evidence.delayMinutes ? `Longest reported delay ${c.evidence.delayMinutes} min` : "No delay reported"}</Badge>
      </div>
      {c.status !== "PENDING" ? (
        <p className="mt-3 text-muted">{c.decidedAt ? `${formatDateTimeIST(c.decidedAt)}. ` : ""}{c.refundPaise ? `Refund ${formatINR(c.refundPaise)}. ` : ""}{c.note ?? ""}</p>
      ) : canEdit && (
        <div className="mt-3 grid gap-3 border-t border-line pt-3 sm:grid-cols-[12rem_1fr]">
          <TextInput label="Refund (₹)" type="number" min={0} step="0.01" value={amount} hint={`Suggested ${formatINR(c.suggestedPaise)}, at most ${formatINR(c.maxPaise)}`} onChange={(e) => setAmount(e.target.value)} />
          <TextInput label="Message to the customer (needed to reject)" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Button size="sm" loading={busy === "approve"} disabled={!!busy || !(paise > 0) || paise > c.maxPaise} onClick={() => decide("approve")}>Approve and open refund</Button>
            <Button size="sm" variant="danger" loading={busy === "reject"} disabled={!!busy || note.trim().length < 3} onClick={() => decide("reject")}>Reject</Button>
          </div>
          {error && <Alert kind="error" className="sm:col-span-2">{error}</Alert>}
        </div>
      )}
    </li>
  );
}
