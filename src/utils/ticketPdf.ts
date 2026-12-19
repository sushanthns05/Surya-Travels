import type { Booking } from "@/services/bookings";
import { formatDateIST, formatDuration, formatINR } from "@shared";
import { GENDER_LABEL } from "./bookingText";
import { saveGeneratedFile } from "@/native/platform";

export const verificationUrl = (reference: string) => `https://suryatravels.web.app/pnr-status?ref=${encodeURIComponent(reference)}`;

/** Indian-number-safe currency for the PDF core fonts (which lack the ₹ glyph). */
const rs = (paise: number) => formatINR(paise).replace("₹", "Rs. ");

/** Builds a printable A4 e-ticket. The QR code carries only a non-sensitive verification URL. */
export async function downloadTicketPdf(b: Booking, support: { email: string; phone: string } | null): Promise<void> {
  const [{ jsPDF }, QR] = await Promise.all([import("jspdf"), import("qrcode")]);
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  const navy: [number, number, number] = [20, 43, 74];
  const orange: [number, number, number] = [245, 158, 11];
  const j = b.journey;

  // Header band
  doc.setFillColor(...navy);
  doc.rect(0, 0, W, 86, "F");
  doc.setFillColor(...orange);
  doc.circle(56, 46, 14, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.text("SURYA TRAVELS", 82, 44);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text("Your Journey. Our Responsibility.", 82, 58);
  doc.setFontSize(10);
  doc.text(b.mode === "train" ? "TRAIN E-TICKET" : "BUS E-TICKET", W - 40, 40, { align: "right" });
  doc.text(`Booking ref: ${b.reference}`, W - 40, 56, { align: "right" });

  const testPay = !b.isDemo && b.payment?.provider === "demo";
  if (testPay) {
    doc.saveGraphicsState();
    // @ts-expect-error GState exists at runtime on jsPDF instances
    doc.setGState(new doc.GState({ opacity: 0.1 }));
    doc.setTextColor(180, 110, 10);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(64);
    doc.text("TEST PAYMENT", W / 2, 470, { align: "center", angle: 35 });
    doc.restoreGraphicsState();
  }
  // Demo watermark
  if (b.isDemo) {
    doc.saveGraphicsState();
    // @ts-expect-error GState exists at runtime on jsPDF instances
    doc.setGState(new doc.GState({ opacity: 0.12 }));
    doc.setTextColor(200, 30, 30);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(72);
    doc.text("DEMO BOOKING", W / 2, 470, { align: "center", angle: 35 });
    doc.restoreGraphicsState();
  }

  let y = 116;
  doc.setTextColor(32, 41, 56);
  if (b.isDemo) {
    doc.setFillColor(255, 248, 235);
    doc.setDrawColor(...orange);
    doc.roundedRect(40, y - 14, W - 80, 34, 4, 4, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(146, 64, 14);
    doc.text("DEMO BOOKING - NOT VALID FOR TRAVEL. Simulated inventory; no railway PNR or operator ticket has been issued.", 50, y + 6);
    y += 36;
  }

  const qr = await QR.toDataURL(verificationUrl(b.reference), { margin: 1, width: 240, errorCorrectionLevel: "M" });
  doc.addImage(qr, "PNG", W - 150, y - 4, 110, 110);

  doc.setTextColor(32, 41, 56);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  const title = b.mode === "train" ? `${j.trainNumber}  ${j.trainName}` : `${j.operatorName}`;
  doc.text(title, 40, y + 8);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text(b.mode === "train" ? `Class: ${j.classCode} (${j.className})${j.quota === "TQ" ? "  |  Quota: Tatkal" : ""}` : `${j.busName}  |  ${j.fleetNo}`, 40, y + 26);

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
  kv("Journey date", formatDateIST(j.journeyDate), 40, y);
  kv("Departure", j.departure, 230, y);
  kv("Arrival", j.arrival, 320, y);
  kv("Duration", formatDuration(j.durationMin), 410, y);
  y += 36;
  if (b.mode === "bus") {
    kv("Boarding point", `${j.boardingPoint.time}  ${j.boardingPoint.name}`.slice(0, 48), 40, y);
    kv("Dropping point", `${j.droppingPoint.time}  ${j.droppingPoint.name}`.slice(0, 40), 300, y);
    y += 36;
  }
  kv("Booking status", b.status.replace("_", " "), 40, y);
  kv("Payment", b.paymentStatus.replace("_", " ") + (b.payment?.provider === "demo" ? " (test payment, not charged)" : ""), 230, y);
  kv("Booked on", b.createdAt ? new Date(b.createdAt.toMillis()).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "-", 380, y);
  y += 44;

  // Passengers table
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
    doc.text(GENDER_LABEL[p.gender] ?? p.gender, cols[3], y);
    const moved = b.mode === "train" && p.allocation?.bookingLabel && p.allocation.bookingLabel !== p.allocation.label;
    doc.text(b.mode === "train" ? (p.allocation?.label ?? "-") + (moved ? ` (booked ${p.allocation!.bookingLabel})` : "") + (b.isDemo ? " (sim.)" : "") : `Seat ${p.seatId}`, cols[4], y);
    doc.setDrawColor(228, 231, 236);
    doc.line(40, y + 6, W - 40, y + 6);
  });
  y += 34;

  // Fare
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("Fare summary", 40, y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  for (const l of b.fare.lines) {
    y += 16;
    doc.text(l.label, 40, y);
    doc.text(l.amountPaise < 0 ? `- ${rs(-l.amountPaise)}` : rs(l.amountPaise), 300, y, { align: "right" });
  }
  y += 18;
  doc.setFont("helvetica", "bold");
  doc.text("Total paid", 40, y);
  doc.text(rs(b.fare.totalPaise), 300, y, { align: "right" });
  doc.setFont("helvetica", "normal");

  // Footer: policy & support
  y = Math.max(y + 36, 690);
  doc.setDrawColor(228, 231, 236);
  doc.line(40, y - 14, W - 40, y - 14);
  doc.setFontSize(8.5);
  doc.setTextColor(102, 112, 133);
  const lines = doc.splitTextToSize(
    `Cancellation: refunds depend on time before departure as per the Surya Travels cancellation policy; convenience fee and GST are non-refundable. ` +
      `Carry a valid photo ID. Verify this booking at ${verificationUrl(b.reference)}. ` +
      `Support: ${support?.email ?? "see suryatravels.web.app/help"}${support?.phone ? ` | ${support.phone}` : ""}. ` +
      (b.isDemo ? "This is a DEMO booking generated from simulated inventory and is not a valid travel document." : ""),
    W - 80,
  );
  doc.text(lines, 40, y);
  const filename = `SuryaTravels-${b.reference}.pdf`;
  await saveGeneratedFile({
    filename,
    mimeType: "application/pdf",
    base64: () => doc.output("datauristring").split(",")[1] ?? "",
    browserSave: () => doc.save(filename),
  });
}
