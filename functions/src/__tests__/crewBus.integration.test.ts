/** Bus crew start GPS tracking with the number painted on the bus, against the emulators. */
process.env.GCLOUD_PROJECT ||= "demo-surya-travels";

import { beforeAll, describe, expect, it } from "vitest";
import { db } from "../lib/firebase";
import type { CallContext } from "../lib/context";
import { buildDemoBuses } from "../catalog/demoCatalog";
import { crewBusId, ingestBusLocation, startTrackingSession, updateSessionStatus } from "../tracking/bus.service";

const now = Date.now();
const ctx = (uid: string): CallContext => ({ uid, email: `${uid}@example.com`, emailVerified: true, role: null, ip: "127.0.0.1", now });
const date = "2027-01-06";
const one = "crew-bus-one";
const two = "crew-bus-two";

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("FIRESTORE_EMULATOR_HOST not set");
  const { id: _id, ...bus } = buildDemoBuses()[0]!;
  await db().collection("buses").doc(one).set({ ...bus, fleetNo: "ST-B9001", active: true });
  await db().collection("buses").doc(two).set({ ...bus, fleetNo: "ST-B9002", active: true });
  await db().collection("users").doc("crew-1").set({ role: "driver", assignedBusId: "ST-B9001" });
  await db().collection("users").doc("rider-1").set({ role: "customer" });
});

describe("crew bus number", () => {
  it("finds the bus by its number, however it is typed, or by its id", async () => {
    for (const typed of ["ST-B9001", "st-b9001", " STB9001 ", "st b 9001", one]) expect(await crewBusId(typed)).toBe(one);
    expect(await crewBusId("ST-B8888")).toBe("ST-B8888");
  });

  it("tracks the whole trip under the bus customers see", async () => {
    const started = await startTrackingSession(ctx("crew-1"), { busId: "ST-B9001", tripId: date });
    expect(started).toMatchObject({ busId: one, sessionId: `${one}_${date}`, status: "ACTIVE" });
    const { location } = await ingestBusLocation(ctx("crew-1"), { busId: "ST-B9001", tripId: date, latitude: 12.97, longitude: 77.59, timestamp: now } as never);
    expect(location.busId).toBe(one);
    expect((await db().collection("busTracking").doc(`${one}_${date}`).get()).data()).toMatchObject({ busId: one, latitude: 12.97, source: "DRIVER_GPS" });
    expect(await updateSessionStatus(ctx("crew-1"), { busId: "ST-B9001", tripId: date, status: "COMPLETED" })).toMatchObject({ sessionId: `${one}_${date}` });
  });

  it("still refuses another crew's bus, customers and unknown buses", async () => {
    await expect(startTrackingSession(ctx("crew-1"), { busId: "ST-B9002", tripId: date })).rejects.toMatchObject({ code: "permission-denied" });
    await expect(startTrackingSession(ctx("rider-1"), { busId: "ST-B9001", tripId: date })).rejects.toMatchObject({ code: "permission-denied" });
    await db().collection("users").doc("crew-2").set({ role: "driver" });
    await expect(startTrackingSession(ctx("crew-2"), { busId: "ST-B8888", tripId: date })).rejects.toMatchObject({ code: "not-found" });
  });
});
