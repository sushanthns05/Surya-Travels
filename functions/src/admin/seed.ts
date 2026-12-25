import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { buildDemoBuses, buildDemoRoutes, DEMO_OPERATORS } from "../catalog/demoCatalog";
import { buildTrainList } from "../catalog/trainList";
import { listStartDate, retireOtherTrains, trainListFrom } from "../trains/trainListSwitch";
import {
  DEFAULT_CANCELLATION_RULES,
  DEFAULT_FEE_SETTINGS,
  DEFAULT_SMART_FARE_RULES,
  SURYA_CONTACT,
  SURYA_FAQS,
  SURYA_POLICIES,
  SURYA_SUPPORT,
  addDays,
  type Bus,
  formatDateIST,
  isListedTrain,
  isPlaceholderText,
  istToEpoch,
  todayIST,
} from "../shared";

const DEFAULT_FAQS = SURYA_FAQS;

const DEFAULT_PUBLIC_SETTINGS = {
  companyName: "Surya Travels",
  contact: SURYA_CONTACT,
  support: SURYA_SUPPORT,
  policies: SURYA_POLICIES,
};

const LAUNCH_ANNOUNCEMENT_BODY = "Book Surya trains and buses online and pay securely by UPI.";

/**
 * Replaces pre-launch placeholder text (contact "To be configured", placeholder policies, test-payment notes) in
 * the default content documents with Surya's standard content. Text an admin has written is kept.
 */
async function replacePlaceholderContent(db: Firestore): Promise<number> {
  let n = 0;
  const pub = db.collection("appSettings").doc("public");
  const ps = await pub.get();
  if (ps.exists) {
    const d = ps.data() ?? {};
    const patch: Record<string, unknown> = {};
    for (const [group, std] of [["contact", SURYA_CONTACT], ["support", SURYA_SUPPORT], ["policies", SURYA_POLICIES]] as const)
      for (const [k, v] of Object.entries(std)) if (!d[group]?.[k] || isPlaceholderText(d[group][k])) patch[`${group}.${k}`] = v;
    if (Object.keys(patch).length) { await pub.update({ ...patch, updatedAt: FieldValue.serverTimestamp() }); n++; }
  }
  for (const [i, f] of SURYA_FAQS.entries()) {
    const ref = db.collection("faqs").doc(`default-${i + 1}`);
    const snap = await ref.get();
    if (snap.exists && (isPlaceholderText(snap.data()?.answer) || isPlaceholderText(snap.data()?.question))) { await ref.update({ ...f, updatedAt: FieldValue.serverTimestamp() }); n++; }
  }
  const ann = db.collection("announcements").doc("service-launch");
  const as = await ann.get();
  if (as.exists && isPlaceholderText(as.data()?.body)) { await ann.update({ body: LAUNCH_ANNOUNCEMENT_BODY, updatedAt: FieldValue.serverTimestamp() }); n++; }
  return n;
}

/** Updates stop times and fares of untouched catalogue trains to match the current timetable. Returns how many changed. */
/**
 * One pass over the catalogue trains (each document read once): inserts missing trains and brings stop times and
 * fares of untouched Surya trains up to date. Trains an admin has edited (updatedBy set) are never changed.
 */
async function syncCatalogTrains(db: Firestore, trains: ReturnType<typeof buildTrainList>): Promise<{ inserted: number; updated: number }> {
  let inserted = 0;
  let updated = 0;
  const now = Date.now();
  // One read of the whole collection (cheaper than per-document reads, and a few requests on Supabase).
  const current = new Map((await db.collection("trains").get()).docs.map((d) => [d.id, d] as const));
  for (let i = 0; i < trains.length; i += 100) {
    const chunk = trains.slice(i, i + 100);
    const batch = db.batch();
    let writes = 0;
    chunk.forEach((t) => {
      const s = current.get(t.id);
      if (!s) {
        const { id, ...data } = t as unknown as { id: string } & Record<string, unknown>;
        batch.set(db.collection("trains").doc(id), { ...data, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
        inserted++;
        writes++;
        return;
      }
      const d = s.data();
      if (!d || d.provider !== "surya" || d.updatedBy) return; // not Surya's, or edited by an admin
      const end = t.serviceEndDate ?? null;
      if (JSON.stringify(d.stops) === JSON.stringify(t.stops) && JSON.stringify(d.classes) === JSON.stringify(t.classes) && (d.serviceEndDate ?? null) === end && d.type === t.type) return;
      // New stations: runs that have already left finish with the stops they started with.
      const codes = (x: { code: string }[] | undefined) => (x ?? []).map((y) => y.code).join();
      // The same goes for new times on the current list, once its first run has left.
      const running = isListedTrain(t) && istToEpoch(String(d.serviceStartDate ?? t.serviceStartDate), t.stops[0]!.departure!, 0) < now;
      const earlier = codes(d.stops) === codes(t.stops) && !(running && JSON.stringify(d.stops) !== JSON.stringify(t.stops)) ? {} : { earlier: { until: now, stops: d.stops, classes: d.classes } };
      batch.update(s.ref, { stops: t.stops, stationCodes: t.stationCodes, classes: t.classes, type: t.type, ...earlier, serviceEndDate: end, updatedAt: FieldValue.serverTimestamp() });
      updated++;
      writes++;
    });
    if (writes) await batch.commit();
  }
  return { inserted, updated };
}

/**
 * Catalogue buses that no admin has edited get the current route's stops and times (boarding points, the towns on
 * the way, dropping points) and fares; others are inserted. Booked tickets keep the stops they were booked with.
 */
async function syncCatalogBuses(db: Firestore, buses: Bus[]): Promise<{ inserted: number; updated: number }> {
  let inserted = 0;
  let updated = 0;
  const current = new Map((await db.collection("buses").get()).docs.map((d) => [d.id, d] as const));
  for (let i = 0; i < buses.length; i += 100) {
    const batch = db.batch();
    let writes = 0;
    for (const bus of buses.slice(i, i + 100)) {
      const s = current.get(bus.id);
      const { id, ...data } = bus;
      if (!s) {
        batch.set(db.collection("buses").doc(id), { ...data, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
        inserted++;
        writes++;
        continue;
      }
      const d = s.data();
      if (!d || d.provider !== "surya" || d.updatedBy) continue;
      const next = { boardingPoints: bus.boardingPoints, via: bus.via ?? [], droppingPoints: bus.droppingPoints, durationMin: bus.durationMin, fares: bus.fares };
      if (JSON.stringify([d.boardingPoints, d.via ?? [], d.droppingPoints, d.durationMin, d.fares]) === JSON.stringify(Object.values(next))) continue;
      batch.update(s.ref, { ...next, updatedAt: FieldValue.serverTimestamp() });
      updated++;
      writes++;
    }
    if (writes) await batch.commit();
  }
  return { inserted, updated };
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

  // The train list of 26 December 2026. The first time, every train before it gets its last day of service.
  const switched = await trainListFrom();
  const empty = !switched && (await db.collection("trains").limit(1).get()).empty;
  const start = switched ?? (empty ? defaultServiceStartDate() : listStartDate(Date.now()));
  const synced = await syncCatalogTrains(db, buildTrainList(start));
  counts.trains = synced.inserted;
  counts.trainsUpdated = synced.updated;
  if (!switched) counts.trainsRetired = await retireOtherTrains(start);
  // Buses are already on the road: a bus route added now runs from yesterday, so its overnight buses are running.
  const busSync = await syncCatalogBuses(db, buildDemoBuses(addDays(todayIST(), -1)));
  counts.buses = busSync.inserted;
  counts.busesUpdated = busSync.updated;
  await insertMissing("operators", DEMO_OPERATORS.map((o) => ({ ...o, active: true })));
  await insertMissing("routes", buildDemoRoutes() as unknown as { id: string }[]);
  await insertMissing("faqs", DEFAULT_FAQS.map((f, i) => ({ id: `default-${i + 1}`, ...f, active: true })));
  await insertMissing("announcements", [
    { id: "service-launch", title: `Surya trains and buses run from ${formatDateIST(start)}`, body: LAUNCH_ANNOUNCEMENT_BODY, kind: "info", active: true, order: 0 },
  ]);
  const today = todayIST();
  await insertMissing("coupons", [
    { id: "WELCOME10", code: "WELCOME10", description: "10% off your first booking (up to ₹150)", type: "PERCENT", value: 10, maxDiscountRupees: 150, minAmountRupees: 300, modes: ["train", "bus"], validFrom: today, validTo: addDays(today, 365), usageLimit: 10000, perUserLimit: 1, usedCount: 0, active: true },
    { id: "BUS50", code: "BUS50", description: "Flat ₹50 off bus bookings above ₹500", type: "FLAT", value: 50, maxDiscountRupees: null, minAmountRupees: 500, modes: ["bus"], validFrom: today, validTo: addDays(today, 365), usageLimit: null, perUserLimit: 3, usedCount: 0, active: true },
  ]);
  await insertMissing("appSettings", [
    { id: "public", ...DEFAULT_PUBLIC_SETTINGS },
    { id: "operations", fees: DEFAULT_FEE_SETTINGS, cancellation: DEFAULT_CANCELLATION_RULES, smartFare: DEFAULT_SMART_FARE_RULES },
  ]);
  counts.placeholdersReplaced = await replacePlaceholderContent(db);
  return counts;
}
