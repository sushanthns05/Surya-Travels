/**
 * Loading the Surya timetable starts the timetable on real track distances: tickets on runs still to leave move to
 * the new times, tickets on a run already on its way keep theirs. Runs against the emulators.
 */
process.env.GCLOUD_PROJECT ||= "demo-surya-travels";
process.env.DISABLE_RATE_LIMIT = "true";
process.env.SEARCH_CACHE_MS = "0";
process.env.PAYMENT_MODE = "demo";
Object.assign(process.env, { TRAIN_TRACKING_PROVIDER: "timetable", ALLOW_TIMETABLE_ESTIMATES: "true" });
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../lib/firebase";
import { dispatch } from "../lib/dispatcher";
import type { CallContext } from "../lib/context";
import { adminOps, publicOps } from "../api";
import { seedDemoCatalog } from "../admin/seed";
import { setRealFromCache } from "../lib/timetable";
import { invalidateCaches } from "../lib/catalogCache";
import { getTrainTrackingProvider } from "../tracking/train.provider";
import { addDays, CHART_LEAD_MS, istToEpoch, todayIST, type TrainSearchResult } from "../shared";

const ctx = (role: "super_admin" | "ops_admin" | null, now = Date.now()): CallContext => ({ uid: role ? `real-${role}` : null, email: null, emailVerified: true, role, ip: "127.0.0.1", now });
const call = <T = any>(ops: typeof publicOps, c: CallContext, op: string, data: unknown) => dispatch(ops, c, { op, data }) as Promise<T>;
const settings = () => db().collection("appSettings").doc("timetable");
const reset = async () => {
  await settings().delete().catch(() => undefined);
  setRealFromCache(null);
  invalidateCaches();
};
const day = addDays(todayIST(), 20);
/** The NS SuperFast from Kengeri: Udupi to Karwar, by the timetable before real distances. */
const ticket = (startDate: string) => ({
  mode: "train", status: "CONFIRMED", chartAt: istToEpoch(startDate, "18:00", 0) - CHART_LEAD_MS, uid: "counter:real-test", reference: `REAL-${startDate}`, passengers: [], contact: {},
  journey: {
    trainId: "st-592006", trainNumber: "592006", trainName: "Surya NS SuperFast Express", from: "KGI", to: "KAWR", startDate, journeyDate: startDate,
    departure: "18:40", arrival: "06:03", departureEpoch: istToEpoch(startDate, "18:40", 0), arrivalEpoch: istToEpoch(startDate, "06:03", 1), distanceKm: 774,
  },
});

beforeAll(async () => {
  if ((await db().collection("trains").limit(1).get()).empty) await seedDemoCatalog(db());
  await reset();
  await Promise.all([db().collection("bookings").doc("real-next").set(ticket(day)), db().collection("bookings").doc("real-gone").set(ticket(addDays(todayIST(), -1)))]);
});
// The other test files share this database.
afterAll(async () => {
  await Promise.all(["real-next", "real-gone"].map((id) => db().collection("bookings").doc(id).delete()));
  await reset();
});

describe("Timetable on real distances", () => {
  it("tells the admin how many tickets would move, and changes nothing by asking", async () => {
    const r = await call<{ from: number | null; tickets: number }>(adminOps, ctx("super_admin"), "getRealTimetable", undefined);
    expect(r.from).toBeNull();
    expect(r.tickets).toBeGreaterThanOrEqual(1);
    expect((await db().collection("bookings").doc("real-next").get()).data()!.journey.arrival).toBe("06:03");
  });

  it("starts when a Super Admin loads the timetable, and moves the tickets of runs still to leave", async () => {
    await expect(call(adminOps, ctx("ops_admin"), "seedDemoCatalog", { confirm: "LOAD_TIMETABLE" })).rejects.toMatchObject({ code: "permission-denied" });
    const r = await call<{ retimed: { moved: number } }>(adminOps, ctx("super_admin"), "seedDemoCatalog", { confirm: "LOAD_TIMETABLE" });
    expect(r.retimed.moved).toBeGreaterThanOrEqual(1);
    const doc = (await db().collection("bookings").doc("real-next").get()).data()!;
    const next = doc.journey;
    expect(doc.chartAt).toBe(next.departureEpoch - CHART_LEAD_MS);
    expect(next).toMatchObject({ departure: "18:40", startDate: day, distanceKm: 622 });
    expect(next.arrivalEpoch).toBeLessThan(istToEpoch(day, "06:03", 1));
    // Last night's train is on its way: its ticket keeps the times it was sold with.
    expect((await db().collection("bookings").doc("real-gone").get()).data()!.journey.arrival).toBe("06:03");
    // Search shows the time the ticket now has.
    const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "KGI", to: "KAWR", date: day });
    const found = s.results.find((x) => x.number === "592006")!;
    expect(found.arrivalEpoch).toBe(next.arrivalEpoch);
  });

  it("keeps its starting moment and moves nothing twice when loaded again", async () => {
    const from = (await settings().get()).data()!.realFrom;
    const r = await call<{ retimed: { moved: number } }>(adminOps, ctx("super_admin", Date.now() + 60_000), "seedDemoCatalog", { confirm: "LOAD_TIMETABLE" });
    expect(r.retimed.moved).toBe(0);
    expect((await settings().get()).data()!.realFrom).toBe(from);
  });

  it("gives a train new stations from the next run on; runs already gone keep the old ones, and tickets move along", async () => {
    const ref = db().collection("trains").doc("st-96001");
    const old = ["SBC", "KGI", "MYA", "MYS"];
    const full = (await ref.get()).data()!;
    expect(full.stationCodes).toEqual(["SBC", "KGI", "BID", "RMGM", "CPT", "MAD", "MYA", "PANP", "MYS"]);
    const stops = full.stops.filter((x: { code: string }) => old.includes(x.code));
    await ref.update({ stops, stationCodes: old, type: "Intercity", earlier: null, serviceStartDate: addDays(todayIST(), -5) }); // in service since before today
    const j = { trainId: "st-96001", trainNumber: "96001", trainName: "Hourly", from: "SBC", to: "MYS", startDate: day, journeyDate: day, departure: "05:00", arrival: "06:30", departureEpoch: istToEpoch(day, "05:00"), arrivalEpoch: istToEpoch(day, "06:30"), distanceKm: 137 };
    await db().collection("bookings").doc("real-next").set({ ...ticket(day), reference: "REAL-MYS", journey: j });
    const before = await call<{ tickets: number }>(adminOps, ctx("super_admin"), "getRealTimetable", undefined);
    expect(before.tickets).toBe(1);

    const r = await call<{ retimed: { moved: number } }>(adminOps, ctx("super_admin"), "seedDemoCatalog", { confirm: "LOAD_TIMETABLE" });
    expect(r.retimed.moved).toBe(1);
    const now = (await ref.get()).data()!;
    expect(now).toMatchObject({ type: "Express", stationCodes: full.stationCodes, earlier: { stops } });
    const moved = (await db().collection("bookings").doc("real-next").get()).data()!.journey;
    expect(moved.departure).toBe("05:00");

    const stopsOn = async (date: string) => (await getTrainTrackingProvider().getLiveStatus("96001", date, Date.now())).stops.map((x) => x.code);
    expect(await stopsOn(addDays(todayIST(), -1))).toEqual(old);
    expect(await stopsOn(day)).toEqual(full.stationCodes);
    // A new station can be booked on the coming runs.
    const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "BID", to: "PANP", date: day });
    expect(s.results.some((x) => x.number === "96001")).toBe(true);
    expect(s.results.some((x) => x.number === "142002")).toBe(false);
    const gone = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "BID", to: "PANP", date: todayIST() });
    expect(Array.isArray(gone.results)).toBe(true);
    await ref.update({ earlier: null, serviceStartDate: full.serviceStartDate });
  });

  it("shows the real distances and substations on tracking", async () => {
    const st = await getTrainTrackingProvider().getLiveStatus("592006", day, Date.now());
    expect(st.totalDistanceKm).toBe(622);
    const ghat = st.stops.find((x) => x.code === "SKLR")!;
    expect(ghat.passThrough!.map((h) => h.code)).toEqual(["DNGL", "YDK", "SVGL"]);
    for (const h of ghat.passThrough!) expect(h.distanceKm > ghat.distanceKm && h.distanceKm < 289, h.code).toBe(true);
    const local = await getTrainTrackingProvider().getLiveStatus("60001", day, Date.now());
    expect(local.stops.map((x) => x.code)).toEqual(["SKLR", "YDK", "SVGL", "SBHR"]);
    expect(local.trackAnchors!.length).toBeGreaterThanOrEqual(4);
  });
});
