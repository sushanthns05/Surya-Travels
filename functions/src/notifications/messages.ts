/**
 * Customer and operations messages for a booking: ticket confirmation (email with the e-ticket PDF),
 * chart prepared (final status 4 hours before departure, with the updated ticket), tickets not confirmed at
 * chart time, and the full reservation chart for operations staff.
 */
import { FieldValue } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { jsPDF } from "jspdf";
import QR from "qrcode";
import { db } from "../lib/firebase";
import { boardingOf, CLAIM_REASON_LABELS, formatDateIST, formatINR, insuranceText, insuredNames, QUOTA_NAMES, type BoardingPoint, type BookingClaim, type Quota } from "../shared";
import { SURYA_CONTACT } from "../shared/defaultContent";
import { buildChartPdf, buildTicketPdf, formatPnr, ticketCheckUrl, type ChartPdfRow, type TicketPdfBooking } from "../shared/ticketPdf";
import { sendEmail, type DeliveryStatus } from "./delivery";

const SITE = "https://suryatravels.web.app";
const libs = { jsPDF: jsPDF as never, QR: QR as never };

interface BookingData extends TicketPdfBooking {
  uid: string;
  contact: { email: string; phone: string };
  isDemo?: boolean;
  createdAt?: { toMillis(): number };
  cancellation?: { reason?: string } | null;
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

async function support(): Promise<{ email: string; phone: string }> {
  try {
    const s = (await db().collection("appSettings").doc("public").get()).data() as { support?: { email?: string; phone?: string } } | undefined;
    const email = s?.support?.email && /@/.test(s.support.email) ? s.support.email : SURYA_CONTACT.email;
    return { email, phone: s?.support?.phone || SURYA_CONTACT.phone };
  } catch {
    return { email: SURYA_CONTACT.email, phone: SURYA_CONTACT.phone };
  }
}

const boardText = (p: BoardingPoint) => `${p.name} (${p.code}) on ${formatDateIST(p.date)} at ${p.departure}`;

function journeyLine(b: BookingData): string {
  const j = b.journey;
  return b.mode === "train"
    ? `${j.trainNumber} ${j.trainName}, ${j.fromName} (${j.from}) to ${j.toName} (${j.to}), ${formatDateIST(j.journeyDate)}, departs ${j.departure}, class ${j.classCode}${j.quota && j.quota !== "GN" ? ` (${QUOTA_NAMES[j.quota as Quota] ?? j.quota} quota)` : ""}${j.currentBooking ? " (current booking)" : ""}${j.boardAt ? `. Board at ${boardText(j.boardAt)}` : ""}`
    : `${j.operatorName}, ${j.fromCity} to ${j.toCity}, ${formatDateIST(j.journeyDate)}, departs ${j.departure}`;
}

const passengerLines = (b: BookingData) =>
  b.passengers.map((p, i) => `${i + 1}. ${p.name} (${p.age}${p.gender}) - ${b.mode === "train" ? (p.allocation?.label ?? "-") : `Seat ${p.seatId}`}`);

function html(title: string, intro: string, b: BookingData, extra: string, sup: { email: string; phone: string }): string {
  const rows = b.passengers
    .map((p, i) => `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee">${i + 1}</td><td style="padding:6px 8px;border-bottom:1px solid #eee">${esc(p.name)}</td><td style="padding:6px 8px;border-bottom:1px solid #eee">${esc(p.age)} ${esc(p.gender)}</td><td style="padding:6px 8px;border-bottom:1px solid #eee"><b>${esc(b.mode === "train" ? (p.allocation?.label ?? "-") : `Seat ${p.seatId}`)}</b></td></tr>`)
    .join("");
  return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:620px;margin:auto;color:#202938">
<div style="background:#142b4a;color:#fff;padding:18px 22px"><b style="font-size:20px">SURYA TRAVELS</b><br><span style="font-size:12px;opacity:.8">Your Journey. Our Responsibility.</span></div>
<div style="padding:20px 22px">
<h2 style="margin:0 0 8px;font-size:19px">${esc(title)}</h2>
<p style="margin:0 0 14px">${esc(intro)}</p>
${b.pnr ? `<p style="margin:0 0 4px;font-size:13px;color:#667085">PNR</p><p style="margin:0 0 10px;font-size:22px;font-family:monospace;letter-spacing:1px"><b>${esc(formatPnr(b.pnr))}</b></p>` : ""}<p style="margin:0 0 4px;font-size:13px;color:#667085">BOOKING REFERENCE</p><p style="margin:0 0 14px;font-size:18px;font-family:monospace"><b>${esc(b.reference)}</b></p>
<p style="margin:0 0 14px">${esc(journeyLine(b))}</p>
<table style="border-collapse:collapse;width:100%;font-size:14px"><tr style="background:#f7f8fa;text-align:left"><th style="padding:6px 8px">#</th><th style="padding:6px 8px">Passenger</th><th style="padding:6px 8px">Age</th><th style="padding:6px 8px">${b.mode === "train" ? "Status / Coach / Berth" : "Seat"}</th></tr>${rows}</table>
${extra}
<p style="margin:18px 0 0;font-size:13px;color:#667085">Carry a valid photo ID. Check your ${b.pnr ? "PNR status" : "booking"} any time at <a href="${ticketCheckUrl(b)}">${esc(ticketCheckUrl(b))}</a>.<br>Help: ${esc(sup.email)} · ${esc(sup.phone)}</p>
</div></div>`;
}

async function ticketAttachment(b: BookingData, sup: { email: string; phone: string }) {
  const doc = await buildTicketPdf({ ...b, bookedAtMs: b.createdAt?.toMillis?.() ?? null }, sup, libs);
  return { filename: `SuryaTravels-${b.reference}.pdf`, base64: Buffer.from(doc.output("arraybuffer") as ArrayBuffer).toString("base64") };
}

async function load(bookingId: string): Promise<BookingData | null> {
  const s = await db().collection("bookings").doc(bookingId).get();
  return s.exists ? (s.data() as BookingData) : null;
}

export interface DeliveryResult {
  email: DeliveryStatus;
  error: string | null;
}
type Outcome = DeliveryResult | { skipped: string };

async function record(bookingId: string, key: string, email: { status: DeliveryStatus; error?: string }, prevAttempts = 0): Promise<DeliveryResult> {
  const result = { email: email.status, error: email.error ?? null };
  // Failed sends are counted so the automatic retry (retryFailedEmails) backs off and eventually stops.
  const attempts = email.status === "FAILED" ? prevAttempts + 1 : 0;
  await db()
    .collection("bookings")
    .doc(bookingId)
    .set({ delivery: { [key]: { email: email.status, error: result.error, at: Date.now(), attempts } }, emailStatus: email.status, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
    .catch(() => undefined);
  return result;
}

const attemptsOf = (b: BookingData, key: string) => Number((b as { delivery?: Record<string, { attempts?: number }> }).delivery?.[key]?.attempts ?? 0);

/** Ticket confirmed: email with the e-ticket PDF attached. `update` says what changed when the ticket is sent again. */
export async function deliverTicket(bookingId: string, update?: { title: string; intro: string }): Promise<Outcome> {
  try {
    const b = await load(bookingId);
    if (!b) return { skipped: "Booking not found" };
    if (b.status !== "CONFIRMED") return { skipped: `The booking is ${b.status.toLowerCase().replace("_", " ")}, so there is no ticket to send.` };
    const sup = await support();
    const link = b.uid.startsWith("counter:") ? ticketCheckUrl(b) : `${SITE}/booking/confirmation/${bookingId}`;
    const insured = insuredNames(b);
    const cover = insured.length ? insuranceText(b.insurance!, insured) : "";
    const text =
      `${update ? `${update.title}. ${update.intro}\n\nTicket ${b.reference}.` : `Your Surya Travels ticket ${b.reference} is confirmed.`}${b.pnr ? ` PNR: ${formatPnr(b.pnr)}.` : ""}\n\n${journeyLine(b)}\n\n${passengerLines(b).join("\n")}\n\nTotal paid: ${formatINR(b.fare.totalPaise)}\n${cover ? `\n${cover}\n` : ""}` +
      (b.mode === "train" && b.passengers.some((p) => p.allocation && /^(RAC|WL)/.test(p.allocation.label))
        ? `\nRAC and waitlisted passengers move up automatically as berths free up. The final status is emailed when the chart is prepared, 4 hours before departure.\n`
        : b.mode === "train" && !b.chartPrepared
          ? `\nThe chart is prepared 4 hours before departure; we'll email you then.\n`
          : "") +
      `\nYour e-ticket is attached. View it online: ${link}\nHelp: ${sup.email} | ${sup.phone}`;
    const email = await sendEmail({
      to: b.contact.email,
      subject: `${update?.title ?? "Ticket confirmed"}: ${b.reference}${b.pnr ? ` · PNR ${formatPnr(b.pnr)}` : ""} · ${b.mode === "train" ? `${b.journey.trainNumber} ${b.journey.from}→${b.journey.to}` : `${b.journey.fromCity}→${b.journey.toCity}`} · ${formatDateIST(b.journey.journeyDate)}`,
      text,
      html: html(
        update?.title ?? "Your ticket is confirmed",
        update ? `${update.intro} Your updated e-ticket is attached.` : "Thank you for booking with Surya Travels. Your e-ticket is attached to this email.",
        b,
        `<p style="margin:14px 0 0">Total paid: <b>${esc(formatINR(b.fare.totalPaise))}</b></p>${cover ? `<p style="margin:14px 0 0;font-size:13px">${esc(cover)}</p>` : ""}<p style="margin:14px 0 0"><a href="${esc(link)}" style="background:#f59e0b;color:#142b4a;padding:10px 16px;text-decoration:none;border-radius:6px;font-weight:bold">View ticket</a></p>${b.mode === "train" && !b.chartPrepared ? `<p style="margin:14px 0 0;font-size:14px">The chart is prepared 4 hours before departure; we'll email your final berth details then.</p>` : ""}`,
        sup,
      ),
      attachments: [await ticketAttachment(b, sup)],
    });
    return await record(bookingId, "ticket", email, attemptsOf(b, "ticket"));
  } catch (e) {
    logger.warn("Ticket delivery failed", { bookingId, err: (e as Error).message });
    return { email: "FAILED", error: (e as Error).message };
  }
}

/** Chart prepared: the passenger's final status, with the updated e-ticket. */
export async function deliverChartStatus(bookingId: string): Promise<Outcome> {
  try {
    const b = await load(bookingId);
    if (!b) return { skipped: "Booking not found" };
    if (b.mode !== "train") return { skipped: "Charts are prepared for train bookings only." };
    if (b.status !== "CONFIRMED") return { skipped: `The booking is ${b.status.toLowerCase().replace("_", " ")}.` };
    if (!b.chartPrepared) return { skipped: "The chart for this train has not been prepared yet (it is prepared 4 hours before departure). Send the ticket email instead." };
    const sup = await support();
    const finals = passengerLines(b);
    const email = await sendEmail({
      to: b.contact.email,
      subject: `Chart prepared: ${b.reference}${b.pnr ? ` · PNR ${formatPnr(b.pnr)}` : ""} · ${b.journey.trainNumber} · ${formatDateIST(b.journey.journeyDate)}`,
      text: `The chart for your journey has been prepared. Final status:\n\n${journeyLine(b)}\n\n${finals.join("\n")}\n\nRAC passengers share a side-lower berth. Your updated e-ticket is attached.\nHelp: ${sup.email} | ${sup.phone}`,
      html: html("Chart prepared: your final status", "The reservation chart for your train has been prepared. These are your final coach and berth details.", b, `<p style="margin:14px 0 0;font-size:14px">RAC passengers travel sharing a side-lower berth. Your updated e-ticket is attached.</p>`, sup),
      attachments: [await ticketAttachment(b, sup)],
    });
    return await record(bookingId, "chart", email, attemptsOf(b, "chart"));
  } catch (e) {
    logger.warn("Chart status delivery failed", { bookingId, err: (e as Error).message });
    return { email: "FAILED", error: (e as Error).message };
  }
}

/** Waitlisted ticket not confirmed at chart time: cancelled with a refund. */
export async function deliverNotConfirmed(bookingId: string, refundPaise: number): Promise<void> {
  try {
    const b = await load(bookingId);
    if (!b) return;
    const sup = await support();
    const refund = refundPaise > 0 ? `A refund of ${formatINR(refundPaise)} (fare minus ₹60 clerkage per passenger${b.insurance ? ", plus your travel insurance premium" : ""}) has been started and will reach your original payment method.` : "";
    const email = await sendEmail({
      to: b.contact.email,
      subject: `Not confirmed: ${b.reference} · ${b.journey.trainNumber} · ${formatDateIST(b.journey.journeyDate)}`,
      text: `We're sorry: your waitlisted ticket ${b.reference} was not confirmed when the chart was prepared, so it has been cancelled.\n\n${journeyLine(b)}\n\n${refund}\nHelp: ${sup.email} | ${sup.phone}`,
      html: html("Your waitlisted ticket was not confirmed", "We're sorry: no berth became free before the chart was prepared, so this ticket has been cancelled. You cannot travel on it.", b, refund ? `<p style="margin:14px 0 0">${esc(refund)}</p>` : "", sup),
    });
    await record(bookingId, "notConfirmed", email, attemptsOf(b, "notConfirmed"));
  } catch (e) {
    logger.warn("Not-confirmed delivery failed", { bookingId, err: (e as Error).message });
  }
}

/** Some passengers cancelled, the others still travel: who was cancelled, the refund, and the updated e-ticket. */
export async function deliverPartialCancellation(bookingId: string): Promise<Outcome> {
  try {
    const b = (await load(bookingId)) as (BookingData & { partialCancellations?: { passengers: number[]; refundPaise: number; byRole?: string | null; claimId?: string }[]; payment?: { provider?: string } | null }) | null;
    const last = b?.partialCancellations?.at(-1);
    if (!b || !last) return { skipped: "No passenger has been cancelled on this booking." };
    if (b.status !== "CONFIRMED") return { skipped: "The whole booking has been cancelled." };
    const sup = await support();
    const names = last.passengers.map((i) => b.passengers[i]?.name).filter(Boolean).join(", ");
    const intro = `${last.claimId ? "We have approved your refund claim and removed" : last.byRole && last.byRole !== "customer" ? "Surya Travels has cancelled" : "As you asked, we have cancelled"} ${names} on this ticket. ${last.passengers.length === 1 ? "This passenger" : "These passengers"} cannot travel on it; the others are still booked. Your updated e-ticket is attached.`;
    const refundText =
      last.refundPaise > 0
        ? `A refund of ${formatINR(last.refundPaise)} has been started. It will be returned ${PROVIDER_WAY[b.payment?.provider ?? ""] ?? "to your original payment method"}, and we will email you again as soon as the money has been sent.`
        : "Under the cancellation policy no refund is due for this cancellation.";
    const email = await sendEmail({
      to: b.contact.email,
      subject: `Passenger cancelled: ${b.reference} · ${last.refundPaise > 0 ? `refund ${formatINR(last.refundPaise)}` : "no refund due"}`,
      text: `${intro}\n\nBooking ${b.reference}\n${journeyLine(b)}\n\n${passengerLines(b).join("\n")}\n\n${refundText}\n\nHelp: ${sup.email} | ${sup.phone}`,
      html: html("Passenger cancelled", intro, b, `<p style="margin:14px 0 0">${esc(refundText)}</p>`, sup),
      attachments: [await ticketAttachment(b, sup)],
    });
    return await record(bookingId, "partialCancellation", email, attemptsOf(b, "partialCancellation"));
  } catch (e) {
    logger.warn("Passenger cancellation email failed", { bookingId, err: (e as Error).message });
    return { email: "FAILED", error: (e as Error).message };
  }
}

/** Refund claim turned down: the reason, and that the ticket is unchanged. */
export async function deliverClaimRejected(bookingId: string): Promise<Outcome> {
  try {
    const b = (await load(bookingId)) as (BookingData & { claim?: BookingClaim | null }) | null;
    if (!b?.claim || b.claim.status !== "REJECTED") return { skipped: "No refund claim has been rejected on this booking." };
    const sup = await support();
    const intro = `We have checked your refund claim (${CLAIM_REASON_LABELS[b.claim.reason]}) and can't approve it. Reason: ${b.claim.note ?? "it does not match our records"}`;
    const extra = `If you think this is wrong, reply to ${sup.email} with your booking reference.`;
    const email = await sendEmail({
      to: b.contact.email,
      subject: `Refund claim not approved: ${b.reference}`,
      text: `${intro}\n\nBooking ${b.reference}\n${journeyLine(b)}\n\n${extra}\nHelp: ${sup.email} | ${sup.phone}`,
      html: html("Refund claim not approved", intro, b, `<p style="margin:14px 0 0">${esc(extra)}</p>`, sup),
    });
    return await record(bookingId, "claim", email, attemptsOf(b, "claim"));
  } catch (e) {
    logger.warn("Refund claim email failed", { bookingId, err: (e as Error).message });
    return { email: "FAILED", error: (e as Error).message };
  }
}

interface RefundData {
  bookingId: string;
  reference: string;
  amountPaise: number;
  status: "PENDING" | "PROCESSING" | "SUCCESSFUL" | "FAILED";
  provider?: string;
  isDemo?: boolean;
  refundUtr?: string;
  refundNote?: string;
  providerRefundId?: string;
}

const PROVIDER_WAY: Record<string, string> = {
  razorpay: "to the card, UPI app or bank account you paid with",
  upi_direct: "by UPI to the account you paid from",
  counter: "as arranged at the Surya Travels counter",
};

const moneyTable = (rows: [string, string][]) =>
  `<table style="border-collapse:collapse;margin:14px 0 0;font-size:14px">${rows.map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#667085">${esc(k)}</td><td style="padding:4px 0"><b>${esc(v)}</b></td></tr>`).join("")}</table>`;

/** Booking cancelled: what was paid, the cancellation charge and the refund due (or that none is due). */
export async function deliverCancellation(bookingId: string): Promise<Outcome> {
  try {
    const b = (await load(bookingId)) as (BookingData & { status: string; fare: { totalPaise: number }; payment?: { provider?: string } | null; cancellation?: { refundPaise?: number; refundPercent?: number; at?: number; byRole?: string; claimId?: string } | null; refund?: { amountPaise?: number } | null; partialCancellations?: { refundPaise: number }[] }) | null;
    if (!b) return { skipped: "Booking not found" };
    if (b.status !== "CANCELLED") return { skipped: "The booking is not cancelled." };
    const sup = await support();
    const paid = b.payment ? b.fare.totalPaise : 0;
    // Passengers cancelled earlier had their own refunds, which this email only mentions.
    const partial = b.partialCancellations?.length ? b.partialCancellations.reduce((n, p) => n + p.refundPaise, 0) : null;
    const refund = Number((partial === null ? b.refund?.amountPaise : null) ?? b.cancellation?.refundPaise ?? 0);
    const way = PROVIDER_WAY[b.payment?.provider ?? ""] ?? "to your original payment method";
    const byUs = b.cancellation?.byRole && b.cancellation.byRole !== "customer";
    const intro = b.cancellation?.claimId ? "We have approved your refund claim, so this ticket is now closed. It can no longer be used to travel." : byUs ? "Surya Travels has cancelled this booking. You cannot travel on it." : "Your booking has been cancelled as you asked. You cannot travel on it.";
    const refundText = !paid
      ? "No payment was taken for this booking, so there is nothing to refund."
      : refund > 0
        ? `A refund of ${formatINR(refund)} has been started. It will be returned ${way}, and we will email you again as soon as the money has been sent.`
        : "Under the cancellation policy no refund is due for this cancellation.";
    const rows: [string, string][] = paid ? [["Amount paid", formatINR(paid)], ...(partial ? ([["Refunded for passengers cancelled earlier", formatINR(partial)]] as [string, string][]) : []), [b.cancellation?.claimId ? "Not refunded" : "Cancellation charge", formatINR(Math.max(0, paid - (partial ?? 0) - refund))], ["Refund", formatINR(refund)]] : [];
    const email = await sendEmail({
      to: b.contact.email,
      subject: `${b.cancellation?.claimId ? "Refund claim approved" : "Cancelled"}: ${b.reference} · ${refund > 0 ? `refund ${formatINR(refund)}` : "no refund due"}`,
      text: `${intro}\n\nBooking ${b.reference}\n${journeyLine(b)}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}${rows.length ? "\n\n" : ""}${refundText}\n\nHelp: ${sup.email} | ${sup.phone}`,
      html: html(b.cancellation?.claimId ? "Refund claim approved" : "Booking cancelled", intro, b, `${rows.length ? moneyTable(rows) : ""}<p style="margin:14px 0 0">${esc(refundText)}</p>`, sup),
    });
    return await record(bookingId, "cancellation", email, attemptsOf(b, "cancellation"));
  } catch (e) {
    logger.warn("Cancellation email failed", { bookingId, err: (e as Error).message });
    return { email: "FAILED", error: (e as Error).message };
  }
}

/**
 * Refund sent (or failed): emailed whenever a refund reaches SUCCESSFUL or FAILED, whatever the reason for it
 * (cancellation, waitlist not confirmed, failed or duplicate payment). Sent once per refund and status.
 */
export async function deliverRefundUpdate(refundId: string, opts: { force?: boolean } = {}): Promise<Outcome> {
  try {
    const rs = await db().collection("refunds").doc(refundId).get();
    if (!rs.exists) return { skipped: "Refund not found" };
    const r = rs.data() as RefundData;
    if (r.status !== "SUCCESSFUL" && r.status !== "FAILED") return { skipped: "The refund has not been sent yet." };
    const b = (await load(r.bookingId)) as (BookingData & { delivery?: Record<string, { email?: string; refundId?: string; refundStatus?: string }> }) | null;
    if (!b) return { skipped: "Booking not found" };
    const prev = b.delivery?.refund;
    if (!opts.force && prev?.email === "SENT" && prev.refundId === refundId && prev.refundStatus === r.status) return { skipped: "Already emailed." };
    const sup = await support();
    const amount = formatINR(r.amountPaise);
    const way = PROVIDER_WAY[r.provider ?? ""] ?? "to your original payment method";
    let title: string;
    let intro: string;
    let detail: string;
    if (r.status === "SUCCESSFUL") {
      title = "Your refund has been sent";
      intro = r.isDemo ? `The refund of ${amount} for this booking is complete. This booking was paid with a test payment, so no money was charged or returned.` : `We have sent your refund of ${amount} ${way}.`;
      const ref = r.refundUtr ? `UPI reference (UTR): ${r.refundUtr}` : r.providerRefundId ? `Refund ID: ${r.providerRefundId}` : r.refundNote ? `Details: ${r.refundNote}` : "";
      detail = `${ref ? `${ref}. ` : ""}${r.provider === "razorpay" ? "Banks usually show it within 5–7 working days." : r.provider === "upi_direct" ? "UPI refunds usually show within a few minutes; check your bank app." : ""} If you can't see it, reply with your booking reference.`;
    } else {
      title = "Your refund could not be sent yet";
      intro = `We tried to send your refund of ${amount}, but it did not go through. Nothing is lost: our team will retry and email you when it has been sent.`;
      detail = "If you have changed bank accounts or UPI IDs since paying, contact us so we can send it to the right place.";
    }
    const rows: [string, string][] = [["Refund amount", amount], ["Status", r.status === "SUCCESSFUL" ? "Sent" : "Not sent yet"]];
    if (r.refundUtr) rows.push(["UPI reference (UTR)", r.refundUtr]);
    else if (r.providerRefundId) rows.push(["Refund ID", r.providerRefundId]);
    const email = await sendEmail({
      to: b.contact.email,
      subject: r.status === "SUCCESSFUL" ? `Refund sent: ${amount} for ${b.reference}` : `Refund pending: ${b.reference}`,
      text: `${intro}\n\nBooking ${b.reference}\n${journeyLine(b)}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${detail}\n\nHelp: ${sup.email} | ${sup.phone}`,
      html: html(title, intro, b, `${moneyTable(rows)}<p style="margin:14px 0 0">${esc(detail)}</p>`, sup),
    });
    const result = { email: email.status, error: email.error ?? null };
    const attempts = email.status === "FAILED" ? attemptsOf(b, "refund") + 1 : 0;
    await db()
      .collection("bookings")
      .doc(r.bookingId)
      .set({ delivery: { refund: { email: email.status, error: result.error, at: Date.now(), attempts, refundId, refundStatus: r.status } }, emailStatus: email.status, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
      .catch(() => undefined);
    return result;
  } catch (e) {
    logger.warn("Refund email failed", { refundId, err: (e as Error).message });
    return { email: "FAILED", error: (e as Error).message };
  }
}

/** Full reservation chart for one train run, emailed once to operations (CHART_EMAIL_TO, comma-separated). */
export async function deliverRunChart(trainId: string, startDate: string, now = Date.now(), opts: { force?: boolean; to?: string[] } = {}): Promise<"SENT" | "SKIPPED" | "FAILED" | "DISABLED"> {
  const to = opts.to?.length ? opts.to : (process.env.CHART_EMAIL_TO ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const runRef = db().collection("chartRuns").doc(`${trainId}_${startDate}`);
  if (opts.force) {
    await runRef.set({ trainId, startDate, resentAt: now }, { merge: true });
  } else {
    try {
      await runRef.create({ trainId, startDate, preparedAt: now });
    } catch {
      return "SKIPPED"; // already prepared and sent
    }
  }
  try {
    const snap = await db().collection("bookings").where("journey.trainId", "==", trainId).where("journey.startDate", "==", startDate).get();
    const rows: ChartPdfRow[] = [];
    let train = { number: "", name: "" };
    for (const d of snap.docs) {
      const b = d.data() as BookingData;
      train = { number: String(b.journey.trainNumber), name: String(b.journey.trainName) };
      const dropped = b.status === "CANCELLED" && /chart/i.test(b.cancellation?.reason ?? "");
      if (b.status !== "CONFIRMED" && !dropped) continue;
      for (const p of b.passengers) {
        const a = p.allocation as { status?: string; coach?: string; berth?: number; berthType?: string; label?: string } | null | undefined;
        if (!a || a.status === "CAN") continue;
        rows.push({
          classCode: String(b.journey.classCode),
          coach: a.coach ?? "-",
          berth: a.berth ? `${a.berth}${a.berthType ? ` ${a.berthType}` : ""}` : "-",
          status: dropped ? "NOT CONFIRMED" : a.status === "CHILD_NO_BERTH" ? "CHILD" : (a.status ?? "-"),
          name: p.name,
          age: p.age,
          gender: p.gender,
          from: boardingOf(b.journey).code,
          to: String(b.journey.to),
          reference: b.pnr ?? b.reference,
        });
      }
    }
    const order = (r: ChartPdfRow) => (r.status === "CNF" || r.status === "CHILD" ? 0 : r.status === "RAC" ? 1 : 2);
    rows.sort((a, b) => a.classCode.localeCompare(b.classCode) || order(a) - order(b) || a.coach.localeCompare(b.coach, undefined, { numeric: true }) || (parseInt(a.berth) || 0) - (parseInt(b.berth) || 0));
    if (!to.length || !rows.length) {
      await runRef.set({ passengers: rows.length, email: to.length ? "NO_PASSENGERS" : "DISABLED" }, { merge: true });
      return to.length ? "SKIPPED" : "DISABLED";
    }
    const doc = buildChartPdf({ trainNumber: train.number, trainName: train.name, startDate, preparedAtMs: now }, rows, libs);
    const base64 = Buffer.from(doc.output("arraybuffer") as ArrayBuffer).toString("base64");
    const csv = ["Class,Coach,Berth,Status,Passenger,Age,Gender,From,To,PNR", ...rows.map((r) => [r.classCode, r.coach, r.berth, r.status, `"${r.name.replace(/"/g, '""')}"`, r.age, r.gender, r.from, r.to, r.reference].join(","))].join("\n");
    let failed = false;
    for (const addr of to) {
      const r = await sendEmail({
        to: addr,
        subject: `Reservation chart: ${train.number} ${train.name} · ${formatDateIST(startDate)} · ${rows.length} passengers`,
        text: `The reservation chart for ${train.number} ${train.name} starting ${formatDateIST(startDate)} has been prepared (${rows.length} passengers). PDF and CSV attached.`,
        html: `<p>The reservation chart for <b>${esc(train.number)} ${esc(train.name)}</b> starting <b>${esc(formatDateIST(startDate))}</b> has been prepared: ${rows.length} passengers. The PDF and a CSV are attached; the live chart is in Admin → Passenger charts.</p>`,
        attachments: [
          { filename: `Chart-${train.number}-${startDate}.pdf`, base64 },
          { filename: `Chart-${train.number}-${startDate}.csv`, base64: Buffer.from(csv, "utf8").toString("base64") },
        ],
      });
      if (r.status !== "SENT") failed = true;
    }
    const prev = (await runRef.get()).data()?.attempts ?? 0;
    await runRef.set({ passengers: rows.length, email: failed ? "FAILED" : "SENT", attempts: failed ? prev + 1 : 0, lastAttemptAt: now }, { merge: true });
    return failed ? "FAILED" : "SENT";
  } catch (e) {
    logger.warn("Run chart delivery failed", { trainId, startDate, err: (e as Error).message });
    return "FAILED";
  }
}

/** What is configured, for the admin screens (no secrets). */
export function deliverySetup() {
  const e = (k: string) => (process.env[k] ?? "").trim();
  return {
    email: e("EMAIL_PROVIDER") && e("EMAIL_PROVIDER") !== "none" && e("EMAIL_FROM") ? { provider: e("EMAIL_PROVIDER"), from: e("EMAIL_FROM") } : null,
    chartEmailTo: e("CHART_EMAIL_TO").split(",").map((s) => s.trim()).filter(Boolean),
  };
}

const MAX_ATTEMPTS = 8;
/** Wait before the next try after n failures: 5, 10, 20, 40 minutes… up to 2 hours. */
const backoffMs = (n: number) => Math.min(2 * 3_600_000, 5 * 60_000 * 2 ** Math.max(0, n - 1));

/**
 * Runs with the upkeep every 5 minutes, so emails go out automatically even when the first try failed or email
 * wasn't set up yet: ticket, chart-status and not-confirmed emails that FAILED are tried again with back-off
 * (up to 8 times), and ones skipped because email wasn't configured are sent once it is. Only for journeys
 * that haven't departed. Operations chart emails for recent runs are retried the same way.
 */
export async function retryFailedEmails(now = Date.now()): Promise<{ retried: number }> {
  if (!deliverySetup().email) return { retried: 0 };
  let retried = 0;
  for (const status of ["FAILED", "DISABLED"] as const) {
    const snap = await db().collection("bookings").where("emailStatus", "==", status).get();
    for (const d of snap.docs) {
      const b = d.data() as BookingData & { delivery?: Record<string, { email: string; at?: number; attempts?: number }>; journey: { departureEpoch?: number } };
      const departed = typeof b.journey.departureEpoch === "number" && b.journey.departureEpoch < now;
      const due = (key: string) => {
        const r = b.delivery?.[key];
        if (!r || (r.email !== "FAILED" && r.email !== "DISABLED")) return false;
        const n = r.attempts ?? 0;
        return r.email === "DISABLED" || (n < MAX_ATTEMPTS && now - (r.at ?? 0) >= backoffMs(n));
      };
      try {
        // Refund and cancellation emails matter after departure too; ticket and chart emails do not.
        const refund = (b as { refund?: { refundId?: string; status?: string } | null }).refund;
        if (refund?.refundId && (refund.status === "SUCCESSFUL" || refund.status === "FAILED") && due("refund")) {
          await deliverRefundUpdate(refund.refundId);
          retried++;
          continue;
        }
        if (b.status === "CANCELLED" && due("cancellation")) {
          await deliverCancellation(d.id);
          retried++;
          continue;
        }
        if (b.status === "CONFIRMED" && due("partialCancellation")) {
          await deliverPartialCancellation(d.id);
          retried++;
          continue;
        }
        if ((b as { claim?: { status?: string } | null }).claim?.status === "REJECTED" && due("claim")) {
          await deliverClaimRejected(d.id);
          retried++;
          continue;
        }
        if (departed) continue;
        if (b.status === "CANCELLED" && due("notConfirmed")) {
          await deliverNotConfirmed(d.id, Number((b as { refund?: { amountPaise?: number } }).refund?.amountPaise ?? 0));
          retried++;
        } else if (b.status === "CONFIRMED" && b.chartPrepared && due("chart")) {
          await deliverChartStatus(d.id);
          retried++;
        } else if (b.status === "CONFIRMED" && due("ticket")) {
          await deliverTicket(d.id);
          retried++;
        }
      } catch (e) {
        logger.warn("Email retry failed", { bookingId: d.id, err: (e as Error).message });
      }
    }
  }
  const runs = await db().collection("chartRuns").where("preparedAt", ">=", now - 24 * 3_600_000).get();
  for (const r of runs.docs) {
    const x = r.data() as { trainId: string; startDate: string; email?: string; attempts?: number; lastAttemptAt?: number; preparedAt: number };
    const n = x.attempts ?? 0;
    const due = x.email === "DISABLED" || (x.email === "FAILED" && n < MAX_ATTEMPTS && now - (x.lastAttemptAt ?? x.preparedAt) >= backoffMs(n));
    if (!due || !deliverySetup().chartEmailTo.length) continue;
    await deliverRunChart(x.trainId, x.startDate, now, { force: true });
    retried++;
  }
  return { retried };
}
