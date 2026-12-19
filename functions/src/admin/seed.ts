import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { buildDemoBuses, buildDemoRoutes, buildDemoTrains, DEMO_OPERATORS } from "../catalog/demoCatalog";
import { DEFAULT_CANCELLATION_RULES, DEFAULT_FEE_SETTINGS, formatDateIST, todayIST, addDays } from "../shared";

const DEFAULT_FAQS = [
  { question: "Whose trains and buses are listed on Surya Travels?", answer: "Every train and bus listed here is a Surya Travels service with its own Surya train number or fleet number, timetable and seat inventory. Surya Travels tickets are not Indian Railways (IRCTC) e-tickets and no railway PNR is issued; use your Surya booking reference.", category: "General", order: 1 },
  { question: "How long are my selected bus seats held?", answer: "Selected seats are held for you for a limited time (10 minutes by default) while you enter passenger details and pay. If the hold expires, the seats are released for other customers.", category: "Bus", order: 2 },
  { question: "What do AVAILABLE, RAC and WAITLIST mean?", answer: "AVAILABLE means confirmed berths can be allotted. RAC (Reservation Against Cancellation) gives a shared berth. WAITLIST bookings are confirmed only if others cancel. Availability is calculated from the live Surya seat inventory for each run.", category: "Train", order: 3 },
  { question: "How do I cancel a booking?", answer: "Go to My Account → Upcoming journeys, open the booking and choose Cancel booking. The refund amount is calculated from the cancellation policy and shown before you confirm.", category: "Cancellations", order: 4 },
  { question: "When will I receive my refund?", answer: "Refunds are processed by the payment provider after a cancellation is reviewed. You can track refund status (pending, processing, successful or failed) on the booking page. Bookings made with a test payment have nothing to refund, and their refund status is marked as a test.", category: "Cancellations", order: 5 },
  { question: "Which payment methods are supported?", answer: "When online payments are enabled, UPI, cards, net banking and wallets are supported through Razorpay, subject to what the merchant account has enabled. Until online payments are switched on, checkout uses a clearly labelled test payment that charges nothing.", category: "Payments", order: 6 },
];

const DEFAULT_PUBLIC_SETTINGS = {
  companyName: "Surya Travels",
  contact: { email: "To be configured by admin", phone: "To be configured by admin", address: "To be configured by admin" },
  support: { hours: "To be configured by admin", email: "To be configured by admin", phone: "To be configured by admin" },
  policies: {
    terms:
      "These terms are a placeholder and must be reviewed and replaced by the Surya Travels administrator before live operation.\n\n1. Trains and buses listed on Surya Travels are Surya Travels services. Tickets are Surya Travels tickets, not Indian Railways (IRCTC) or third-party operator tickets.\n2. Bookings completed with a test payment (shown as TEST PAYMENT) are not charged.\n3. Customers must provide accurate passenger details.\n4. Refunds are subject to the cancellation policy and to confirmation by the payment provider.",
    cancellation:
      "Cancellation charges depend on how long before departure you cancel. Convenience fees and GST on fees are non-refundable.\n\nBus: 90% of fare refunded if cancelled 24h+ before departure, 75% for 12–24h, 50% for 6–12h, no refund within 6h.\nTrain: 90% for 48h+, 75% for 12–48h, 50% for 4–12h, no refund within 4h, minus a per-passenger class charge.\n\nRefunds are shown as pending until the payment provider confirms them.",
    privacy:
      "Surya Travels collects only the information needed to create and manage bookings (name, age, gender, contact details). Passenger details are visible only to the account holder and authorised support staff. This placeholder policy must be reviewed before live operation.",
  },
};

/** Updates stop times and fares of untouched catalogue trains to match the current timetable. Returns how many changed. */
async function retimeCatalogTrains(db: Firestore, trains: ReturnType<typeof buildDemoTrains>): Promise<number> {
  let n = 0;
  for (let i = 0; i < trains.length; i += 100) {
    const chunk = trains.slice(i, i + 100);
    const snaps = await db.getAll(...chunk.map((t) => db.collection("trains").doc(t.id)));
    const batch = db.batch();
    let writes = 0;
    snaps.forEach((s, j) => {
      const d = s.data();
      if (!s.exists || !d || d.provider !== "surya" || d.updatedBy) return; // missing, not Surya's, or edited by an admin
      const t = chunk[j]!;
      if (JSON.stringify(d.stops) === JSON.stringify(t.stops) && JSON.stringify(d.classes) === JSON.stringify(t.classes)) return;
      batch.update(s.ref, { stops: t.stops, stationCodes: t.stationCodes, classes: t.classes, updatedAt: FieldValue.serverTimestamp() });
      writes++;
    });
    if (writes) await batch.commit();
    n += writes;
  }
  return n;
}

/** First day of service for a fresh catalogue: SERVICE_START_DATE, or tomorrow in IST. */
export function defaultServiceStartDate(now = Date.now()): string {
  const d = process.env.SERVICE_START_DATE;
  return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : addDays(todayIST(now), 1);
}

/**
 * Inserts the Surya timetable catalogue and default content, and safe to re-run. Existing documents are kept, with
 * one exception: catalogue trains that no admin has edited get the current timetable's stop times and class fares
 * (for example after Surya's faster running times or lower fares), so loaded trains stay in step with the
 * catalogue. Running days, the service start date and every admin-edited train are left untouched.
 * In production it runs only when a Super Admin explicitly loads the catalogue (see README).
 */
export async function seedDemoCatalog(db: Firestore): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const insertMissing = async <T extends { id: string }>(collection: string, docs: T[]) => {
    let n = 0;
    for (let i = 0; i < docs.length; i += 100) {
      const chunk = docs.slice(i, i + 100);
      const snaps = await db.getAll(...chunk.map((d) => db.collection(collection).doc(d.id)));
      const batch = db.batch();
      snaps.forEach((s, j) => {
        if (s.exists) return;
        const { id, ...data } = chunk[j] as { id: string } & Record<string, unknown>;
        batch.set(db.collection(collection).doc(id), { ...data, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
        n++;
      });
      await batch.commit();
    }
    counts[collection] = n;
  };

  const start = defaultServiceStartDate();
  const trains = buildDemoTrains(start);
  await insertMissing("trains", trains);
  counts.trainsUpdated = await retimeCatalogTrains(db, trains);
  await insertMissing("buses", buildDemoBuses(start));
  await insertMissing("operators", DEMO_OPERATORS.map((o) => ({ ...o, active: true })));
  await insertMissing("routes", buildDemoRoutes() as unknown as { id: string }[]);
  await insertMissing("faqs", DEFAULT_FAQS.map((f, i) => ({ id: `default-${i + 1}`, ...f, active: true })));
  await insertMissing("announcements", [
    { id: "service-launch", title: `Surya trains and buses run from ${formatDateIST(start)}`, body: "Online payments are in test mode: bookings are confirmed with a test payment and nothing is charged until payments go live.", kind: "info", active: true, order: 0 },
  ]);
  const today = todayIST();
  await insertMissing("coupons", [
    { id: "WELCOME10", code: "WELCOME10", description: "10% off your first booking (up to ₹150)", type: "PERCENT", value: 10, maxDiscountRupees: 150, minAmountRupees: 300, modes: ["train", "bus"], validFrom: today, validTo: addDays(today, 365), usageLimit: 10000, perUserLimit: 1, usedCount: 0, active: true },
    { id: "BUS50", code: "BUS50", description: "Flat ₹50 off bus bookings above ₹500", type: "FLAT", value: 50, maxDiscountRupees: null, minAmountRupees: 500, modes: ["bus"], validFrom: today, validTo: addDays(today, 365), usageLimit: null, perUserLimit: 3, usedCount: 0, active: true },
  ]);
  await insertMissing("appSettings", [
    { id: "public", ...DEFAULT_PUBLIC_SETTINGS },
    { id: "operations", fees: DEFAULT_FEE_SETTINGS, cancellation: DEFAULT_CANCELLATION_RULES },
  ]);
  return counts;
}
