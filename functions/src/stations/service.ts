/**
 * Admin-added stations. Built-in stations ship with the app (shared/stations.ts); stations an admin adds are
 * stored in Firestore `stations/{CODE}` and merged into the shared registry, so search, validation, train
 * editors and tracking all see them. Every process refreshes its copy at most once a minute.
 */
import { FieldValue } from "firebase-admin/firestore";
import { z } from "../shared/zod";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import { writeAudit } from "../lib/audit";
import type { CallContext } from "../lib/context";
import { STATIONS, getStation, isBuiltInStation, setCustomStations, type Station } from "../shared";
import { STATION_COORDS } from "../tracking/geo";

const COLLECTION = "stations";
const TTL_MS = 5 * 60_000;
let loadedAt = 0;
let loading: Promise<void> | null = null;

export const stationInputSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9]{1,6}$/, "Station code: 2–7 letters or digits, starting with a letter"),
  name: z.string().trim().min(2, "Enter the station name").max(60),
  city: z.string().trim().min(2, "Enter the city").max(40),
  state: z.string().trim().min(2, "Enter the state").max(40),
  lat: z.number().min(6, "Latitude must be inside India (6–37.5)").max(37.5, "Latitude must be inside India (6–37.5)"),
  lng: z.number().min(68, "Longitude must be inside India (68–97.5)").max(97.5, "Longitude must be inside India (68–97.5)"),
});
export type StationInput = z.infer<typeof stationInputSchema>;

function fromDoc(d: FirebaseFirestore.DocumentData): Station {
  return { code: String(d.code), name: String(d.name), city: String(d.city), state: String(d.state), lat: Number(d.lat), lng: Number(d.lng), custom: true };
}

async function reload(): Promise<void> {
  const snap = await db().collection(COLLECTION).get();
  setCustomStations(snap.docs.map((d) => fromDoc(d.data())));
  loadedAt = Date.now();
}

/**
 * Makes sure admin-added stations are registered. Never throws: built-in stations keep working if Firestore is down.
 * Only the first request waits for them; later ones are answered while the list is read again.
 */
export async function ensureCustomStations(force = false): Promise<void> {
  if (!force && Date.now() - loadedAt < TTL_MS) return;
  loading ??= reload()
    .catch((e) => console.warn("[stations] could not load admin-added stations:", (e as Error).message))
    .finally(() => { loading = null; });
  if (force || !loadedAt) await loading;
}

export function listCustomStations(): Station[] {
  return STATIONS.filter((s) => s.custom).map(({ code, name, city, state, lat, lng }) => ({ code, name, city, state, lat, lng, custom: true }));
}

/** Every station with its map position, for the admin Stations page. */
export function listAllStations() {
  return STATIONS.map((s) => {
    const c = STATION_COORDS[s.code];
    return { code: s.code, name: s.name, city: s.city, state: s.state, lat: c?.lat ?? s.lat ?? null, lng: c?.lng ?? s.lng ?? null, custom: !!s.custom };
  });
}

export async function upsertStation(ctx: CallContext, input: StationInput & { mode: "create" | "update" }) {
  const { mode, ...data } = input;
  const code = data.code;
  if (isBuiltInStation(code)) fail("already-exists", `${code} is a built-in Surya station (${getStation(code)?.name}). Pick another code.`);
  const ref = db().collection(COLLECTION).doc(code);
  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (mode === "create" && snap.exists) fail("already-exists", `Station code ${code} is already in use.`);
    if (mode === "update" && !snap.exists) fail("not-found", `Station ${code} was not found.`);
    const before = snap.exists ? snap.data() : null;
    tx.set(ref, {
      ...data,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: ctx.uid,
      ...(snap.exists ? { createdAt: before?.createdAt ?? FieldValue.serverTimestamp(), createdBy: before?.createdBy ?? ctx.uid } : { createdAt: FieldValue.serverTimestamp(), createdBy: ctx.uid }),
    });
    writeAudit(ctx, { action: `station.${snap.exists ? "update" : "create"}`, entityType: "station", entityId: code, before, after: data }, tx);
  });
  await ensureCustomStations(true);
  return { code };
}

export async function deleteStation(ctx: CallContext, code: string) {
  if (isBuiltInStation(code)) fail("failed-precondition", "Built-in stations can't be deleted.");
  const ref = db().collection(COLLECTION).doc(code);
  const [trains, routes] = await Promise.all([
    db().collection("trains").where("stationCodes", "array-contains", code).limit(1).get(),
    db().collection("routes").where("stops", "array-contains", code).limit(1).get(),
  ]);
  if (!trains.empty) fail("failed-precondition", `Train ${trains.docs[0]!.data().number ?? trains.docs[0]!.id} stops at ${code}. Remove it from that train first.`);
  if (!routes.empty) fail("failed-precondition", `Route ${routes.docs[0]!.id} uses ${code}. Remove it from that route first.`);
  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) fail("not-found", `Station ${code} was not found.`);
    tx.delete(ref);
    writeAudit(ctx, { action: "station.delete", entityType: "station", entityId: code, before: snap.data(), after: null }, tx);
  });
  await ensureCustomStations(true);
  return { code };
}
