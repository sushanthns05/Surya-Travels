/**
 * Ticket and passenger-chart PDFs, shared by the website (download) and the server (email attachment).
 * jsPDF and qrcode are passed in so this module has no heavy imports of its own.
 */
import { formatDateIST, formatDuration } from "./time";
import { formatINR } from "./pricing";
import { bookedAs } from "./findSeat";
import { QUOTA_NAMES, type Quota } from "./tatkal";
import { ID_PROOF_LABELS, type IdProofType } from "./schemas";
import { insuranceText, insuredNames, type BookingInsurance } from "./insurance";

/* eslint-disable @typescript-eslint/no-explicit-any */
type JsPdfCtor = new (opts: { unit: "pt"; format: "a4"; orientation?: "portrait" | "landscape" }) => any;
interface QrLib {
  toDataURL(text: string, opts: Record<string, unknown>): Promise<string>;
}
export interface PdfLibs {
  jsPDF: JsPdfCtor;
  QR: QrLib;
}

export interface TicketPdfBooking {
  reference: string;
  /** Surya PNR (train tickets). */
  pnr?: string | null;
  mode: "train" | "bus";
  status: string;
  paymentStatus: string;
  journey: Record<string, any> & { journeyDate: string; departure: string; arrival: string; durationMin: number };
  passengers: { name: string; age: number; gender: string; seatId?: string; allocation?: { label: string; bookingLabel?: string } | null }[];
  fare: { lines: { label: string; amountPaise: number }[]; totalPaise: number };
  payment?: { provider: string } | null;
  chartPrepared?: boolean;
  bookedAtMs?: number | null;
  /** Photo ID given at booking (type and last 4 characters) and the position of its passenger. */
  idProof?: { type: string; last4: string; passenger: number } | null;
  insurance?: BookingInsurance | null;
  /** Set when the ticket moved to another train. */
  movedFrom?: unknown;
}

const GENDER: Record<string, string> = { M: "Male", F: "Female", O: "Other" };
export const verificationUrl = (reference: string) => `https://suryatravels.web.app/pnr-status?ref=${encodeURIComponent(reference)}`;
/** Public PNR status page for a Surya PNR. */
export const pnrStatusUrl = (pnr: string) => `https://suryatravels.web.app/pnr-status?pnr=${encodeURIComponent(pnr)}`;
/** Where a ticket's QR code and "verify" line point: its PNR status for a train ticket with a PNR. */
export const ticketCheckUrl = (b: { reference: string; pnr?: string | null }) => (b.pnr ? pnrStatusUrl(b.pnr) : verificationUrl(b.reference));
/** "123 4567890" style grouping, easier to read out. */
export const formatPnr = (pnr: string) => `${pnr.slice(0, 3)}-${pnr.slice(3)}`;
/** The PDF core fonts lack the ₹ glyph. */
const rs = (paise: number) => formatINR(paise).replace("₹", "Rs. ");
const NAVY: [number, number, number] = [20, 43, 74];
const ORANGE: [number, number, number] = [245, 158, 11];

function header(doc: any, W: number, right1: string, right2: string) {
  doc.setFillColor(...NAVY);
  doc.rect(0, 0, W, 86, "F");
  doc.setFillColor(...ORANGE);
  doc.circle(56, 46, 14, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.text("SURYA TRAVELS", 82, 44);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text("Your Journey. Our Responsibility.", 82, 58);
  doc.setFontSize(10);
  doc.text(right1, W - 40, 40, { align: "right" });
  doc.text(right2, W - 40, 56, { align: "right" });
}

/** What passengers must carry, naming the photo ID given at booking when there is one. */
export function idProofLine(b: Pick<TicketPdfBooking, "idProof" | "passengers">): string {
  const p = b.idProof && b.passengers[b.idProof.passenger];
  if (!b.idProof || !p) return "Carry a valid photo ID: staff check the original of one passenger on board.";
  return `Photo ID to carry: the original ${ID_PROOF_LABELS[b.idProof.type as IdProofType] ?? "photo ID"} ending ${b.idProof.last4} of ${p.name}. Staff check it on board.`;
}

/** A4 e-ticket. The QR code carries only a non-sensitive verification URL. */
export async function buildTicketPdf(b: TicketPdfBooking, support: { email: string; phone: string } | null, libs: PdfLibs): Promise<any> {
  const doc = new libs.jsPDF({ unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  const j = b.journey;
  header(doc, W, b.mode === "train" ? (b.pnr ? `TRAIN E-TICKET · PNR ${formatPnr(b.pnr)}` : "TRAIN E-TICKET") : "BUS E-TICKET", `Booking ref: ${b.reference}`);

  if (b.payment?.provider === "demo") {
    doc.saveGraphicsState();
    doc.setGState(new doc.GState({ opacity: 0.1 }));
    doc.setTextColor(180, 110, 10);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(64);
    doc.text("TEST PAYMENT", W / 2, 470, { align: "center", angle: 35 });
    doc.restoreGraphicsState();
  }

  let y = 116;
  const qr = await libs.QR.toDataURL(ticketCheckUrl(b), { margin: 1, width: 240, errorCorrectionLevel: "M" });
  doc.addImage(qr, "PNG", W - 150, y - 4, 110, 110);

  doc.setTextColor(32, 41, 56);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(b.mode === "train" ? `${j.trainNumber}  ${j.trainName}` : `${j.operatorName}`, 40, y + 8);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text(b.mode === "train" ? `Class: ${j.classCode} (${j.className})${j.quota && j.quota !== "GN" ? `  |  Quota: ${QUOTA_NAMES[j.quota as Quota] ?? j.quota}` : ""}${j.currentBooking ? "  |  Current booking" : ""}` : `${j.busName}  |  ${j.fleetNo}`, 40, y + 26);

  const kv = (label: string, value: string, x: number, yy: number) => {
    doc.setFontSize(8);
    doc.setTextColor(102, 112, 133);
    doc.text(label.toUpperCase(), x, yy);
    doc.setFontSize(11);
    doc.setTextColor(32, 41, 56);
    doc.setFont("helvetica", "bold");
    doc.text(value, x, yy + 14);
    doc.setFont("helvetica", "normal");
  };
  y += 56;
  kv("From", b.mode === "train" ? `${j.fromName} (${j.from})` : `${j.fromCity}`, 40, y);
  kv("To", b.mode === "train" ? `${j.toName} (${j.to})` : `${j.toCity}`, 230, y);
  y += 36;
  kv("Journey date", formatDateIST(j.journeyDate, "en"), 40, y);
  kv("Departure", j.departure, 230, y);
  kv("Arrival", j.arrival, 320, y);
  kv("Duration", formatDuration(j.durationMin), 410, y);
  y += 36;
  if (b.mode === "train" && j.boardAt) {
    kv("Board at (changed)", `${j.boardAt.name} (${j.boardAt.code})  ${formatDateIST(j.boardAt.date, "en")}  ${j.boardAt.departure}`.slice(0, 70), 40, y);
    y += 36;
  }
  if (b.mode === "bus") {
    kv("Boarding point", `${j.boardingPoint.time}  ${j.boardingPoint.name}`.slice(0, 48), 40, y);
    kv("Dropping point", `${j.droppingPoint.time}  ${j.droppingPoint.name}`.slice(0, 40), 300, y);
    y += 36;
  }
  kv("Booking status", b.status.replace("_", " ") + (b.chartPrepared ? " (chart prepared)" : ""), 40, y);
  kv("Payment", b.paymentStatus.replace("_", " ") + (b.payment?.provider === "demo" ? " (test payment, not charged)" : ""), 230, y);
  kv("Booked on", b.bookedAtMs ? new Date(b.bookedAtMs).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "-", 380, y);
  y += 44;

  doc.setFillColor(247, 248, 250);
  doc.rect(40, y, W - 80, 20, "F");
  doc.setFontSize(9);
  doc.setFont("helvetica", "bold");
  const cols = [48, 70, 260, 310, 380];
  ["#", "Passenger", "Age", "Gender", b.mode === "train" ? "Status / Coach / Berth" : "Seat"].forEach((h, i) => doc.text(h, cols[i], y + 13));
  doc.setFont("helvetica", "normal");
  y += 20;
  b.passengers.forEach((p, i) => {
    y += 18;
    doc.text(String(i + 1), cols[0], y);
    doc.text(p.name.slice(0, 36), cols[1], y);
    doc.text(String(p.age), cols[2], y);
    doc.text(GENDER[p.gender] ?? p.gender, cols[3], y);
    const booked = b.mode === "train" ? bookedAs(p.allocation, !!b.movedFrom) : null;
    doc.text(b.mode === "train" ? (p.allocation?.label ?? "-") + (booked && booked !== p.allocation?.label ? ` (booked ${booked})` : "") : `Seat ${p.seatId}`, cols[4], y);
    doc.setDrawColor(228, 231, 236);
    doc.line(40, y + 6, W - 40, y + 6);
  });
  y += 22;
  doc.setFontSize(9);
  doc.text(doc.splitTextToSize(idProofLine(b), W - 80), 40, y);
  y += 24;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("Fare summary", 40, y);
  doc.setFont("helvetica", "normal");
  const insured = insuredNames(b);
  if (insured.length) {
    doc.setFontSize(8.5);
    doc.text(doc.splitTextToSize(insuranceText(b.insurance!, insured), W - 380), 340, y);
  }
  doc.setFontSize(10);
  for (const l of b.fare.lines) {
    y += 16;
    doc.text(l.label.replace(/₹/g, "Rs. "), 40, y, { maxWidth: 205 });
    doc.text(l.amountPaise < 0 ? `- ${rs(-l.amountPaise)}` : rs(l.amountPaise), 300, y, { align: "right" });
  }
  y += 18;
  doc.setFont("helvetica", "bold");
  doc.text("Total paid", 40, y);
  doc.text(rs(b.fare.totalPaise), 300, y, { align: "right" });
  doc.setFont("helvetica", "normal");

  y = Math.max(y + 36, 690);
  doc.setDrawColor(228, 231, 236);
  doc.line(40, y - 14, W - 40, y - 14);
  doc.setFontSize(8.5);
  doc.setTextColor(102, 112, 133);
  doc.text(
    doc.splitTextToSize(
      `Cancellation: refunds depend on time before departure as per the Surya Travels cancellation policy; convenience fee and GST are non-refundable. ` +
        `${b.pnr ? `Check PNR ${b.pnr} at ${pnrStatusUrl(b.pnr)}` : `Verify this booking at ${verificationUrl(b.reference)}`}. ` +
        `Support: ${support?.email ?? "see suryatravels.web.app/help"}${support?.phone ? ` | ${support.phone}` : ""}.`,
      W - 80,
    ),
    40,
    y,
  );
  return doc;
}

export interface ChartPdfRow {
  coach: string;
  berth: string;
  status: string;
  name: string;
  age: number;
  gender: string;
  from: string;
  to: string;
  reference: string;
  classCode: string;
}

/** Reservation chart for one train run (landscape A4), as prepared 4 hours before departure. */
export function buildChartPdf(run: { trainNumber: string; trainName: string; startDate: string; preparedAtMs: number }, rows: ChartPdfRow[], libs: Pick<PdfLibs, "jsPDF">): any {
  const doc = new libs.jsPDF({ unit: "pt", format: "a4", orientation: "landscape" });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  header(doc, W, "RESERVATION CHART", `${run.trainNumber} ${run.trainName} · ${formatDateIST(run.startDate, "en")}`);
  doc.setTextColor(32, 41, 56);
  doc.setFontSize(9);
  const cnf = rows.filter((r) => r.status === "CNF").length;
  const rac = rows.filter((r) => r.status === "RAC").length;
  const dropped = rows.filter((r) => r.status === "NOT CONFIRMED").length;
  doc.text(
    `Prepared ${new Date(run.preparedAtMs).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} · ${cnf} confirmed · ${rac} RAC${dropped ? ` · ${dropped} waitlisted not confirmed (cancelled and refunded)` : ""}`,
    40,
    108,
  );
  const cols: [string, number][] = [["Class", 40], ["Coach", 85], ["Berth", 130], ["Status", 175], ["Passenger", 260], ["Age", 450], ["Sex", 485], ["From", 520], ["To", 580], ["PNR", 640]];
  let y = 128;
  const head = () => {
    doc.setFillColor(247, 248, 250);
    doc.rect(36, y, W - 72, 18, "F");
    doc.setFont("helvetica", "bold");
    cols.forEach(([h, x]) => doc.text(h, x, y + 12));
    doc.setFont("helvetica", "normal");
    y += 18;
  };
  head();
  if (!rows.length) doc.text("No passengers booked on this run.", 40, y + 16);
  for (const r of rows) {
    if (y > H - 40) {
      doc.addPage();
      y = 40;
      head();
    }
    y += 15;
    [r.classCode, r.coach, r.berth, r.status, r.name.slice(0, 34), String(r.age), r.gender, r.from, r.to, r.reference].forEach((v, i) => doc.text(v, cols[i]![1], y));
    doc.setDrawColor(235, 237, 240);
    doc.line(36, y + 4, W - 36, y + 4);
  }
  return doc;
}
