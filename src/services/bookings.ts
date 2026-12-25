import { collection, doc, getDocs, limit, onSnapshot, orderBy, query, where, type Unsubscribe } from "@/services/store";
import { db } from "@/services/store";
import type { BookingClaim, BookingInsurance, FamilyRelation, MovedFrom, FareBreakdown, IdProof, TransportMode } from "@shared";

export interface Allocation {
  status: "CNF" | "RAC" | "WL" | "CHILD_NO_BERTH" | "CAN";
  label: string;
  /** Status when booked (e.g. "WL 7"); differs from label once the passenger has moved up. */
  bookingLabel?: string;
  coach?: string;
  berth?: number;
  berthType?: string;
}

export interface Booking {
  id: string;
  reference: string;
  /** Surya PNR (train tickets). */
  pnr?: string | null;
  uid: string;
  mode: TransportMode;
  status: "PENDING_PAYMENT" | "CONFIRMED" | "CANCELLED" | "EXPIRED" | "FAILED";
  paymentStatus: string;
  isDemo: boolean;
  provider: string;
  providerRef?: string | null;
  journey: Record<string, any> & { journeyDate: string; departure: string; arrival: string; departureEpoch: number; arrivalEpoch: number; durationMin: number };
  passengers: { name: string; age: number; gender: string; berthPreference?: string; nationality?: string; seatId?: string; allocation?: Allocation }[];
  contact: { phone: string; email: string };
  fare: FareBreakdown;
  couponCode: string | null;
  paymentMode: "upi" | "razorpay" | "demo";
  /** Set once the chart is prepared (4 hours before departure) for a booking that had RAC or WL passengers. */
  chartPrepared?: boolean;
  expiresAt: number;
  payment?: { provider: string; orderId: string | null; paymentId: string; paidAt: number } | null;
  cancellation?: { at: number; reason: string; refundPaise: number; refundPercent: number; byRole: string } | null;
  refund?: { refundId: string; amountPaise: number; status: string } | null;
  /** Photo ID to be checked on board (type and last 4 characters), with the position of its passenger. */
  idProof?: (IdProof & { passenger: number }) | null;
  /** Optional travel insurance, as it was sold. */
  insurance?: BookingInsurance | null;
  /** Passengers cancelled while the others still travel. */
  partialCancellations?: { at: number; passengers: number[]; reason: string; refundPaise: number; refundId: string | null; byRole: string | null }[];
  /** Set once the ticket has been transferred to family (only once per ticket). */
  transfer?: { at: number; passengers: { index: number; fromName: string; toName: string; relation: FamilyRelation }[] } | null;
  /** The customer agreed to move to another train if still waitlisted at chart time. */
  alternateOk?: boolean;
  /** The train first booked, after such a move. */
  movedFrom?: MovedFrom | null;
  /** Surya moved the ticket to another train: cancelling before departure returns everything paid. */
  freeCancel?: boolean;
  /** The latest refund claim. */
  claim?: BookingClaim | null;
  lastPaymentError?: string;
  failureReason?: string;
  createdAt?: { toMillis(): number };
}

export function watchBooking(id: string, cb: (b: Booking | null, err?: string) => void): Unsubscribe {
  return onSnapshot(
    doc(db, "bookings", id),
    (s) => cb(s.exists() ? ({ id: s.id, ...(s.data() as Omit<Booking, "id">) }) : null),
    (e) => cb(null, e.code === "permission-denied" ? "You don't have access to this booking." : "Could not load the booking."),
  );
}

export async function listMyBookings(uid: string): Promise<Booking[]> {
  const snap = await getDocs(query(collection(db, "bookings"), where("uid", "==", uid), orderBy("createdAt", "desc"), limit(100)));
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Booking, "id">) }));
}

export interface PaymentRecord {
  id: string;
  /** "flight" for payments of airline bookings, which have their own page. */
  mode?: string;
  bookingId: string;
  reference: string;
  provider: string;
  amountPaise: number;
  status: string;
  isDemo: boolean;
  paymentId?: string;
  createdAt?: { toMillis(): number };
}

export async function listMyPayments(uid: string): Promise<PaymentRecord[]> {
  const snap = await getDocs(query(collection(db, "payments"), where("uid", "==", uid), orderBy("createdAt", "desc"), limit(100)));
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PaymentRecord, "id">) }));
}
