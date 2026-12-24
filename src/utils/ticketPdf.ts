import type { Booking } from "@/services/bookings";
import { buildTicketPdf, verificationUrl } from "@shared/ticketPdf";
import { saveGeneratedFile } from "@/native/platform";
import { orRefresh } from "@/app/newRelease";

export { verificationUrl };

/** Builds and saves the printable A4 e-ticket (the same PDF that is emailed to the customer). */
export async function downloadTicketPdf(b: Booking, support: { email: string; phone: string } | null): Promise<void> {
  const [{ jsPDF }, QR] = await orRefresh(`ticket:${b.id}`, () => Promise.all([import("jspdf"), import("qrcode")]));
  const doc = await buildTicketPdf({ ...b, bookedAtMs: b.createdAt ? b.createdAt.toMillis() : null }, support, { jsPDF: jsPDF as never, QR: QR as never });
  const filename = `SuryaTravels-${b.reference}.pdf`;
  await saveGeneratedFile({
    filename,
    mimeType: "application/pdf",
    base64: () => doc.output("datauristring").split(",")[1] ?? "",
    browserSave: () => doc.save(filename),
  });
}
