/** The e-ticket receipt, made only for a booking the airline has confirmed and ticketed. */
import { layovers, minutesText, CABIN_LABELS, type Cabin, type FlightBookingView } from "./flights";
import { insuranceText } from "./insurance";

export interface PdfDoc {
  setFont(name: string, style: string): unknown;
  setFontSize(n: number): unknown;
  setTextColor(r: number, g: number, b: number): unknown;
  setFillColor(r: number, g: number, b: number): unknown;
  setDrawColor(r: number, g: number, b: number): unknown;
  rect(x: number, y: number, w: number, h: number, s: string): unknown;
  line(a: number, b: number, c: number, d: number): unknown;
  text(t: string | string[], x: number, y: number): unknown;
  splitTextToSize(t: string, w: number): string[];
  addPage(): unknown;
  output(t: string): unknown;
  save(name: string): unknown;
}
const day = (local: string) => `${local.slice(8, 10)}/${local.slice(5, 7)}/${local.slice(0, 4)} ${local.slice(11, 16)}`;

export function buildFlightTicket(b: FlightBookingView, contact: { email: string; phone: string }, Pdf: new (o: { unit: string; format: string }) => PdfDoc): PdfDoc {
  if (b.status !== "CONFIRMED" || !b.ticketed || !b.airlinePnr) throw new Error("The airline has not issued this ticket yet.");
  const d = new Pdf({ unit: "mm", format: "a4" });
  let y = 0;
  const text = (t: string, size = 10, bold = false, x = 14, grey = false) => {
    d.setFont("helvetica", bold ? "bold" : "normal");
    d.setFontSize(size);
    if (grey) d.setTextColor(102, 112, 133);
    else d.setTextColor(32, 41, 56);
    for (const l of d.splitTextToSize(t, 196 - x)) {
      if (y > 280) {
        d.addPage();
        y = 18;
      }
      d.text(l, x, y);
      y += size * 0.45 + 1.4;
    }
  };
  d.setFillColor(20, 43, 74);
  d.rect(0, 0, 210, 24, "F");
  d.setTextColor(255, 255, 255);
  d.setFont("helvetica", "bold");
  d.setFontSize(16);
  d.text("SURYA TRAVELS", 14, 11);
  d.setFontSize(10);
  d.text("Flight e-ticket receipt", 14, 18);
  y = 34;
  text(`Airline booking reference (PNR): ${b.airlinePnr}`, 14, true);
  text(`Surya Travels reference: ${b.reference}`, 10, false, 14, true);
  for (const s of b.offer.slices) {
    y += 4;
    text(`${s.from.city} to ${s.to.city}`, 12, true);
    const waits = layovers(s);
    s.segments.forEach((g, i) => {
      text(`${g.flightNumber}  ${g.marketing.name}${g.operating.name && g.operating.name !== g.marketing.name ? `, operated by ${g.operating.name}` : ""}`, 10, true);
      text(`Departs ${day(g.departLocal)}  ${g.from.name} (${g.from.iata})${g.from.terminal ? `, terminal ${g.from.terminal}` : ""}`);
      text(`Arrives ${day(g.arriveLocal)}  ${g.to.name} (${g.to.iata})${g.to.terminal ? `, terminal ${g.to.terminal}` : ""}`);
      text(`${minutesText(g.durationMin)}${g.cabin ? ` | ${CABIN_LABELS[g.cabin as Cabin] ?? g.cabin}` : ""}${g.checkedBags !== null ? ` | Checked bags: ${g.checkedBags}` : ""}${g.cabinBags !== null ? ` | Cabin bags: ${g.cabinBags}` : ""}`, 9, false, 14, true);
      if (waits[i]) text(`Wait of ${minutesText(waits[i]!.minutes)} at ${waits[i]!.at.name}`, 9, false, 14, true);
      y += 1.5;
    });
  }
  y += 4;
  text("Passengers", 12, true);
  for (const p of b.passengers) text(`${p.title[0]!.toUpperCase() + p.title.slice(1)} ${p.name}${p.ticketNumber ? `   E-ticket ${p.ticketNumber}` : ""}`);
  for (const s of b.services) text(`${s.quantity} x ${s.label}`);
  y += 4;
  text(`Total paid: INR ${(b.fare.totalPaise / 100).toFixed(2)}`, 11, true);
  if (b.insurance) text(insuranceText(b.insurance, b.insurance.passengers.map((i) => b.passengers[i]!.name)), 9);
  y += 3;
  text("Times are local to each airport. Check in with the airline using its booking reference. Carry the travel document used for this booking. Entry, transit and visa rules change: check them with official sources before you travel.", 9, false, 14, true);
  text(`Help: ${contact.email} | ${contact.phone}`, 9, false, 14, true);
  return d;
}
