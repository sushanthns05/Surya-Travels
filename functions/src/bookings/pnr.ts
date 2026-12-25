import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import { isValidPnr, suryaPnr } from "../lib/ids";
import { bookedAs, CHART_LEAD_MS, QUOTA_NAMES, TRAIN_CLASS_NAMES, type BoardingPoint, type Quota, type TrainClass } from "../shared";
import type { BookingDoc } from "./service";

/**
 * Surya PNR: every Surya Travels train ticket gets a 10-digit PNR (passenger name record) when it is booked.
 * Anyone with the PNR can see the ticket's status (no names or contact details); the full ticket needs the
 * booking reference with the booking phone or email.
 */

/** A new PNR no other ticket has. */
export async function newPnr(): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const pnr = suryaPnr();
    const taken = await db().collection("bookings").where("pnr", "==", pnr).limit(1).get();
    if (taken.empty) return pnr;
  }
  return fail("unavailable", "Could not issue a PNR just now. Please try again.");
}

export interface PnrPassengerStatus {
  no: number;
  age: number;
  /** Status when booked, e.g. "CNF/B2/34/LB", "RAC 4", "WL 12". */
  bookingStatus: string;
  /** Status now: moves up as berths free; "CAN" once cancelled. */
  currentStatus: string;
  coach: string | null;
  berth: number | null;
  berthType: string | null;
}

export interface PnrStatus {
  pnr: string;
  /** For the coach position. */
  trainId: string;
  trainNumber: string;
  trainName: string;
  journeyDate: string;
  startDate: string;
  from: string;
  fromName: string;
  to: string;
  toName: string;
  departure: string;
  arrival: string;
  departureEpoch: number;
  arrivalEpoch: number;
  classCode: string;
  className: string;
  quota: string;
  quotaName: string;
  distanceKm: number | null;
  /** Boarding station chosen after booking, when it isn't the original one. */
  boardAt: BoardingPoint | null;
  /** Bought after the chart was prepared. */
  currentBooking: boolean;
  status: "CONFIRMED" | "CANCELLED";
  chart: { prepared: boolean; at: number };
  totalFarePaise: number;
  passengers: PnrPassengerStatus[];
}

const statusOf = (p: BookingDoc["passengers"][number], cancelled: boolean) => {
  if (cancelled) return "CAN";
  return p.allocation?.label ?? "—";
};

/** Public PNR enquiry: the ticket's journey and each passenger's booking and current status, without names. */
export async function getPnrStatus(pnr: string, now: number): Promise<PnrStatus> {
  const p = pnr.replace(/\D/g, "");
  if (!isValidPnr(p)) fail("invalid-argument", "This is not a valid Surya PNR. Please check the 10 digits on your ticket.");
  const snap = await db().collection("bookings").where("pnr", "==", p).limit(1).get();
  const notFound = () => fail("not-found", "No ticket found for this PNR.");
  if (snap.empty) return notFound();
  const b = snap.docs[0]!.data() as BookingDoc & { pnr: string; chartAt?: number | null };
  // A PNR is issued when the ticket is booked; it shows once the ticket is paid for (or after it is cancelled).
  if (b.status !== "CONFIRMED" && b.status !== "CANCELLED") return notFound();
  if (b.status === "CANCELLED" && !b.payment) return notFound();
  const j = b.journey as Record<string, unknown> & { departureEpoch: number; arrivalEpoch: number; journeyDate: string };
  const cancelled = b.status === "CANCELLED";
  const chartAt = typeof b.chartAt === "number" ? b.chartAt : j.departureEpoch - CHART_LEAD_MS;
  const classCode = String(j.classCode ?? "");
  const quota = String(j.quota ?? "GN") as Quota;
  return {
    pnr: p,
    trainId: String(j.trainId ?? ""),
    trainNumber: String(j.trainNumber ?? ""),
    trainName: String(j.trainName ?? ""),
    journeyDate: j.journeyDate,
    startDate: String(j.startDate ?? j.journeyDate),
    from: String(j.from ?? ""),
    fromName: String(j.fromName ?? j.from ?? ""),
    to: String(j.to ?? ""),
    toName: String(j.toName ?? j.to ?? ""),
    departure: String(j.departure ?? ""),
    arrival: String(j.arrival ?? ""),
    departureEpoch: j.departureEpoch,
    arrivalEpoch: j.arrivalEpoch,
    classCode,
    className: TRAIN_CLASS_NAMES[classCode as TrainClass] ?? classCode,
    quota,
    quotaName: QUOTA_NAMES[quota] ?? quota,
    distanceKm: typeof j.distanceKm === "number" ? j.distanceKm : null,
    boardAt: (j.boardAt as BoardingPoint | null | undefined) ?? null,
    currentBooking: j.currentBooking === true,
    status: cancelled ? "CANCELLED" : "CONFIRMED",
    chart: { prepared: !cancelled && (b.chartPrepared === true || now >= chartAt), at: chartAt },
    totalFarePaise: b.fare.totalPaise,
    passengers: b.passengers.map((x, i) => ({
      no: i + 1,
      age: x.age,
      bookingStatus: bookedAs(x.allocation, !!(b as { movedFrom?: unknown }).movedFrom) ?? "—",
      currentStatus: statusOf(x, cancelled),
      coach: cancelled ? null : (x.allocation?.coach ?? null),
      berth: cancelled ? null : (x.allocation?.berth ?? null),
      berthType: cancelled ? null : (x.allocation?.berthType ?? null),
    })),
  };
}

/** Gives a PNR to train tickets booked before PNRs were issued. Safe to run again: it skips tickets that have one. */
export async function assignMissingPnrs(): Promise<number> {
  const snap = await db().collection("bookings").where("mode", "==", "train").get();
  let n = 0;
  for (const d of snap.docs) {
    const v = d.data() as { pnr?: string | null; status?: string };
    if (v.pnr || (v.status !== "CONFIRMED" && v.status !== "CANCELLED" && v.status !== "PENDING_PAYMENT")) continue;
    await d.ref.update({ pnr: await newPnr() });
    n++;
  }
  return n;
}
