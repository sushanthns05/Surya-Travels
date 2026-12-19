import { useState } from "react";
import { collection, query, where } from "firebase/firestore";
import { Alert, EmptyState, Money, PageHeader, Spinner } from "@/components/common/ui";
import { db } from "@/firebase/config";
import type { Booking } from "@/services/bookings";
import { bookingTitle } from "@/utils/bookingText";
import { formatDateIST, formatDateTimeIST } from "@shared";
import { useCanEdit } from "./AdminApp";
import { AdminSection, LoadMore, tsToMillis, usePagedQuery } from "./adminCommon";
import { BookingDetails, UpiReview } from "./AdminBookings";

/** Bookings whose customers paid by UPI and sent a UTR: approve to confirm the ticket, or reject. */
export function AdminPaymentApprovals() {
  const canEdit = useCanEdit();
  const [msg, setMsg] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const list = usePagedQuery<Omit<Booking, "id"> & { updatedAt?: unknown }>(() => query(collection(db, "bookings"), where("paymentStatus", "==", "AWAITING_VERIFICATION")), [], 50);
  const items = [...list.items].sort((a, b) => (tsToMillis(a.updatedAt) ?? 0) - (tsToMillis(b.updatedAt) ?? 0));

  return (
    <div>
      <PageHeader
        title="Payment approvals"
        subtitle="Customers who paid by UPI and sent their 12-digit UTR. Check the credit in Surya Travels' bank or UPI app, then approve to confirm the ticket (berth, RAC or waitlist is allotted then) or reject. Berths stay held while a payment waits here."
      />
      {msg && <Alert kind="success" className="mb-4">{msg}</Alert>}
      {!canEdit && <Alert kind="info" className="mb-4">Only Ops and Super Admins can approve payments.</Alert>}
      <AdminSection title={`Waiting (${items.length})`}>
        {list.loading && !items.length ? (
          <div className="p-6"><Spinner /></div>
        ) : list.error ? (
          <div className="p-4"><Alert kind="error">{list.error}</Alert></div>
        ) : !items.length ? (
          <div className="p-6"><EmptyState title="No payments to approve">New UPI payments appear here as soon as customers submit their UTR.</EmptyState></div>
        ) : (
          <ul className="divide-y divide-line">
            {items.map((b) => {
              const booking = b as Booking;
              return (
                <li key={booking.id} className="grid gap-3 p-4 lg:grid-cols-[1fr_minmax(20rem,26rem)]">
                  <div className="text-sm">
                    <button className="font-mono font-semibold text-royal-700" onClick={() => setViewing(booking.id)}>{booking.reference}</button>
                    <p className="mt-1">{bookingTitle(booking)}</p>
                    <p className="text-muted">{formatDateIST(booking.journey.journeyDate)} · departs {booking.journey.departure} · {booking.passengers.length} passenger{booking.passengers.length > 1 ? "s" : ""}</p>
                    <p className="text-muted">{booking.contact.email} · {booking.contact.phone}</p>
                    <p className="mt-1">Amount <b><Money paise={booking.fare.totalPaise} /></b>{tsToMillis(b.updatedAt) && <span className="text-muted"> · UTR sent {formatDateTimeIST(tsToMillis(b.updatedAt)!)}</span>}</p>
                  </div>
                  {canEdit && (
                    <UpiReview
                      compact
                      b={booking}
                      onDone={async (text) => {
                        setMsg(text);
                        await list.reload();
                      }}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <LoadMore hasMore={list.hasMore} loading={list.loading} onClick={() => void list.loadMore()} />
      </AdminSection>
      {viewing && <BookingDetails id={viewing} onClose={() => setViewing(null)} onChanged={() => void list.reload()} />}
    </div>
  );
}
