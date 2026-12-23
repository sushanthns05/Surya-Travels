/** News about a flight booking: always in the account, and by email when the customer asked for it at booking. */
import { jsPDF } from "jspdf";
import { logger } from "firebase-functions";
import { db } from "../lib/firebase";
import { sendEmail } from "../notifications/delivery";
import { createNotification, type NotificationType } from "../notifications/service";
import { SURYA_CONTACT } from "../shared/defaultContent";
import { formatINR } from "../shared";
import { buildFlightTicket } from "../shared/flightTicketPdf";
import { view, type FlightBookingDoc } from "./bookings";

const SITE = "https://suryatravels.web.app";
export type FlightNews = "paid" | "confirmed" | "confirmedNoTicket" | "ticketed" | "failed" | "cancelled" | "schedule" | "delay" | "departed" | "airlineCancelled" | "gate" | "boarding" | "landed" | "refunded" | "refundFailed";
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function words(b: FlightBookingDoc, news: FlightNews, detail: string): { type: NotificationType; title: string; body: string } {
  const pnr = b.order ? ` Airline booking reference: ${b.order.airlinePnr}.` : "";
  const money = b.refund ? ` A refund of ${formatINR(b.refund.amountPaise)} has been opened.` : "";
  const W: Record<FlightNews, [NotificationType, string, string]> = {
    paid: ["PAYMENT_SUCCESS", "Payment received", `We received ${formatINR(b.payment?.amountPaise ?? 0)} for ${b.reference} and are booking with the airline. Your flight is not confirmed until the airline confirms it.`],
    confirmed: ["BOOKING_CONFIRMED", "The airline confirmed your flight", `${b.reference} is confirmed and your e-ticket is ready.${pnr}`],
    confirmedNoTicket: ["BOOKING_CONFIRMED", "The airline confirmed your flight", `${b.reference} is confirmed.${pnr} The airline is still issuing the e-ticket.`],
    ticketed: ["BOOKING_STATUS", "Your e-ticket is ready", `The airline has issued the e-ticket for ${b.reference}.${pnr}`],
    failed: ["BOOKING_FAILED", "Your flight was not booked", `${b.failureReason ?? "The airline could not be booked."} Reference: ${b.reference}.`],
    cancelled: ["BOOKING_CANCELLED", "Your flight booking is cancelled", `${b.reference} is cancelled.${money}`],
    refunded: ["REFUND_UPDATE", "Your refund has been sent", `We have sent the refund of ${formatINR(b.refund?.amountPaise ?? 0)} for ${b.reference}.`],
    refundFailed: ["REFUND_UPDATE", "Your refund could not be sent yet", `The refund for ${b.reference} did not go through. Our team will try again and tell you when it has been sent.`],
    schedule: ["BOOKING_STATUS", "The airline changed your flight", `The airline has changed the times of ${b.reference}. Please open your booking.`],
    delay: ["DELAY", "Your flight time has changed", detail],
    departed: ["BOOKING_STATUS", "Your flight has departed", detail],
    airlineCancelled: ["DELAY", "The airline cancelled a flight", detail],
    gate: ["BOOKING_STATUS", "Gate for your flight", detail],
    boarding: ["BOOKING_STATUS", "Your flight is boarding", detail],
    landed: ["BOOKING_STATUS", "Your flight has landed", detail],
  };
  const [type, title, body] = W[news];
  return { type, title, body };
}

/** Never throws: a message that fails must not undo a booking. */
export async function notifyFlight(id: string, news: FlightNews, detail = ""): Promise<void> {
  try {
    const b = (await db().collection("flightBookings").doc(id).get()).data() as unknown as FlightBookingDoc;
    const w = words(b, news, detail);
    // Refund news is already in the account: the refund system puts it there.
    if (news !== "refunded" && news !== "refundFailed") await createNotification(b.uid, w);
    // Payment, confirmation, failure and cancellation always go by email; travel-day news only if wanted.
    if (!b.emailUpdates && ["delay", "departed", "gate", "boarding", "landed"].includes(news)) return;
    const link = `${SITE}/flights/booking/${id}`;
    const attach = (news === "confirmed" || news === "ticketed") && b.order?.ticketed;
    const r = await sendEmail({
      to: b.contact.email,
      subject: `${w.title}: ${b.reference}`,
      text: `${w.body}\n\n${link}\n\nHelp: ${SURYA_CONTACT.email} | ${SURYA_CONTACT.phone}`,
      html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:620px;margin:auto;color:#202938"><div style="background:#142b4a;color:#fff;padding:18px 22px"><b style="font-size:20px">SURYA TRAVELS</b></div><div style="padding:20px 22px"><h2 style="margin:0 0 8px;font-size:19px">${esc(w.title)}</h2><p>${esc(w.body)}</p><p><a href="${link}">Open your booking</a></p><p style="font-size:13px;color:#667085">Help: ${esc(SURYA_CONTACT.email)} · ${esc(SURYA_CONTACT.phone)}</p></div></div>`,
      ...(attach ? { attachments: [{ filename: `SuryaTravels-${b.reference}.pdf`, base64: Buffer.from(buildFlightTicket(view(id, b), SURYA_CONTACT, jsPDF as never).output("arraybuffer") as ArrayBuffer).toString("base64") }] } : {}),
    });
    await db().collection("flightNotices").add({ bookingId: id, reference: b.reference, news, email: r.status, at: Date.now() });
  } catch (e) {
    logger.warn("Flight news not sent", { id, news, err: (e as Error).message });
  }
}
