import { FieldValue } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { db } from "../lib/firebase";
import { deliverTicket } from "./messages";

export type NotificationType =
  | "BOOKING_CONFIRMED"
  | "PAYMENT_SUCCESS"
  | "PAYMENT_FAILED"
  | "JOURNEY_REMINDER"
  | "BOOKING_CANCELLED"
  | "REFUND_UPDATE"
  | "ANNOUNCEMENT"
  | "BOOKING_FAILED"
  | "BOOKING_STATUS";

/** In-app notification (users/{uid}/notifications). Owners may only toggle `read`. */
export async function createNotification(uid: string, n: { type: NotificationType; title: string; body: string; bookingId?: string }): Promise<void> {
  if (uid.startsWith("counter:")) return; // counter ticket for a customer without an account
  try {
    await db().collection("users").doc(uid).collection("notifications").add({
      ...n,
      bookingId: n.bookingId ?? null,
      read: false,
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch (e) {
    logger.warn("Failed to create notification", { type: n.type, err: (e as Error).message });
  }
}

/** Booking confirmed: in-app notification, then the email with the e-ticket PDF. */
export async function sendBookingConfirmation(b: { id: string; uid: string; reference: string; mode: string; isDemo: boolean; contact: { email: string }; summary: string }): Promise<void> {
  await createNotification(b.uid, {
    type: "BOOKING_CONFIRMED",
    title: `Booking ${b.reference} confirmed${b.isDemo ? " (test payment)" : ""}`,
    body: b.summary,
    bookingId: b.id,
  });
  void import("../realtime/tatkal").then((m) => m.bookingChanged(b.id)).catch(() => undefined);
  await deliverTicket(b.id);
}
