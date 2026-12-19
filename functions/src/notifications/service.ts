import { FieldValue } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { db } from "../lib/firebase";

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

/**
 * Email is delivered by a pluggable provider. When EMAIL_DELIVERY=trigger-email, messages are queued in
 * `mailQueue` in the format consumed by the official "Trigger Email from Firestore" extension; delivery
 * state is written back by that extension. Nothing here claims an email was sent.
 */
export async function queueEmail(to: string, subject: string, text: string, html?: string): Promise<"QUEUED" | "DISABLED"> {
  if (process.env.EMAIL_DELIVERY !== "trigger-email") return "DISABLED";
  await db().collection("mailQueue").add({ to, message: { subject, text, html: html ?? undefined }, createdAt: FieldValue.serverTimestamp() });
  return "QUEUED";
}

export async function sendBookingConfirmation(b: { id: string; uid: string; reference: string; mode: string; isDemo: boolean; contact: { email: string }; summary: string }): Promise<void> {
  await createNotification(b.uid, {
    type: "BOOKING_CONFIRMED",
    title: `Booking ${b.reference} confirmed${b.isDemo ? " (test payment)" : ""}`,
    body: b.summary,
    bookingId: b.id,
  });
  const status = await queueEmail(
    b.contact.email,
    `Surya Travels booking ${b.reference}${b.isDemo ? " [TEST PAYMENT]" : ""}`,
    `Your ${b.mode} booking ${b.reference} is confirmed.\n${b.summary}\n${b.isDemo ? "\nThis booking was confirmed with a test payment; nothing was charged.\n" : ""}${b.uid.startsWith("counter:") ? `\nCheck its status any time at https://suryatravels.web.app/pnr-status with this reference and your phone number or email.` : `\nView it at https://suryatravels.web.app/booking/confirmation/${b.id}`}`,
  );
  await db().collection("bookings").doc(b.id).set({ emailStatus: status }, { merge: true });
}
