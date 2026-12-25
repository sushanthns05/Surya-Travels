/**
 * Moves Surya to the timetable on real track distances. It is switched on once, when a Super Admin loads the Surya
 * timetable: runs leaving from that moment on keep the new times, and tickets already booked on them move to the new
 * times (same train, coach and berth, same fare paid). Passengers get a notice and their updated e-ticket. Loading
 * again does the same for tickets on trains whose times have changed since, the current train list included.
 */
import { db } from "../lib/firebase";
import { writeAudit } from "../lib/audit";
import type { CallContext } from "../lib/context";
import { getRealFrom, getRetimeFrom, setRealFromCache } from "../lib/timetable";
import { invalidateCaches } from "../lib/catalogCache";
import { realTrain } from "../catalog/realTimetable";
import { buildDemoTrains } from "../catalog/demoCatalog";
import { buildTrainList } from "../catalog/trainList";
import { addDays, asStarted, CHART_LEAD_MS, formatDateIST, istToEpoch, todayIST, type Train } from "../shared";
import { createNotification } from "../notifications/service";
import { deliverTicket } from "../notifications/messages";
import { loadTrain } from "./service";

interface Move {
  id: string;
  uid: string;
  confirmed: boolean;
  reference: string;
  trainNumber: string;
  from: string;
  to: string;
  was: { date: string; departure: string; arrival: string };
  now: { date: string; departure: string; arrival: string };
  patch: Record<string, unknown>;
  chartAt: number;
}

/** The train as loading the Surya timetable leaves it: the catalogue's stops, unless an admin has edited it. */
async function afterLoading(id: string): Promise<Train> {
  const t = await loadTrain(id);
  const next = catalogue().get(id);
  return next && t.provider === "surya" && !(t as { updatedBy?: string }).updatedBy ? { ...t, stops: next.stops, classes: next.classes, type: next.type } : t;
}
let built: Map<string, Train> | null = null;
const catalogue = () => (built ??= new Map([...buildDemoTrains(), ...buildTrainList()].map((t) => [t.id, t])));

/** Tickets on runs still to leave whose times differ on the new timetable. */
async function ticketsToMove(now: number, from: number, load: (id: string) => Promise<Train> = loadTrain): Promise<Move[]> {
  const snap = await db().collection("bookings").where("mode", "==", "train").get();
  const trains = new Map<string, Promise<Train | null>>();
  const out: Move[] = [];
  for (const d of snap.docs) {
    const b = d.data();
    if (b.status !== "CONFIRMED" && b.status !== "PENDING_PAYMENT") continue;
    const j = b.journey;
    if (!j?.trainId || !j.startDate || j.startDate < addDays(todayIST(now), -1)) continue;
    if (!trains.has(j.trainId)) trains.set(j.trainId, load(j.trainId).catch(() => null));
    const own = await trains.get(j.trainId)!;
    if (!own || istToEpoch(j.startDate, own.stops[0]?.departure ?? "00:00", 0) < Math.max(from, now)) continue;
    const t = realTrain(asStarted(own, j.startDate));
    const a = t?.stops.find((s) => s.code === j.from);
    const z = t?.stops.find((s) => s.code === j.to);
    if (!t || !a?.departure || !z?.arrival) continue;
    const at = (s: { arrival: string | null; departure: string | null; dayOffset: number }) => {
      // A halt over midnight: the departure is on the day after the arrival.
      const day = s.dayOffset + (s.arrival && s.departure && s.departure < s.arrival ? 1 : 0);
      return { date: addDays(j.startDate, day), epoch: istToEpoch(j.startDate, s.departure!, day) };
    };
    const dep = at(a);
    const arrivalEpoch = istToEpoch(j.startDate, z.arrival, z.dayOffset);
    if (dep.epoch === j.departureEpoch && arrivalEpoch === j.arrivalEpoch) continue;
    const board = j.boardAt && t.stops.find((s) => s.code === j.boardAt.code);
    out.push({
      id: d.id,
      uid: String(b.uid ?? ""),
      confirmed: b.status === "CONFIRMED",
      reference: String(b.reference ?? d.id),
      trainNumber: String(j.trainNumber),
      from: j.from,
      to: j.to,
      was: { date: j.journeyDate, departure: j.departure, arrival: j.arrival },
      now: { date: dep.date, departure: a.departure, arrival: z.arrival },
      patch: {
        "journey.journeyDate": dep.date,
        "journey.departure": a.departure,
        "journey.arrival": z.arrival,
        "journey.departureEpoch": dep.epoch,
        "journey.arrivalEpoch": arrivalEpoch,
        "journey.durationMin": Math.round((arrivalEpoch - dep.epoch) / 60_000),
        "journey.distanceKm": Math.round((z.distanceKm - a.distanceKm) * 10) / 10,
        ...(board?.departure ? { "journey.boardAt": { ...j.boardAt, departure: board.departure, ...at(board) } } : {}),
        retimedAt: now,
      },
      chartAt: dep.epoch - CHART_LEAD_MS,
    });
  }
  return out;
}

/** For the admin page: since when real distances have applied, and how many tickets loading the timetable now would move. */
export async function realTimetableStatus(now: number): Promise<{ from: number | null; tickets: number }> {
  await getRetimeFrom();
  return { from: getRealFrom(), tickets: (await ticketsToMove(now, now, afterLoading)).length };
}

/** Starts the new timetable now, or finishes moving the tickets if that was interrupted. Safe to run again. */
export async function startRealTimetable(ctx: CallContext): Promise<{ moved: number; emailed: number }> {
  await getRetimeFrom();
  const known = getRealFrom();
  const from = known ?? ctx.now;
  if (known === null) {
    await db().collection("appSettings").doc("timetable").set({ realFrom: from }, { merge: true });
    setRealFromCache(from);
    invalidateCaches();
  }
  const moves = await ticketsToMove(ctx.now, from);
  let emailed = 0;
  let moved = 0;
  for (const m of moves) {
    const ref = db().collection("bookings").doc(m.id);
    const done = await db().runTransaction(async (tx) => {
      const b = (await tx.get(ref)).data();
      if (b?.status !== "CONFIRMED" && b?.status !== "PENDING_PAYMENT") return false; // cancelled meanwhile
      // The chart is prepared a fixed time before departure, so it moves along, unless it is prepared already.
      tx.update(ref, { ...m.patch, ...(typeof b.chartAt === "number" ? { chartAt: m.chartAt } : {}) });
      return true;
    });
    if (!done) continue;
    moved++;
    const day = m.now.date === m.was.date ? "" : `, ${m.was.date}`;
    const body = `${m.trainNumber} now leaves ${m.from} at ${m.now.departure} (was ${m.was.departure}${day}) on ${m.now.date} and reaches ${m.to} at ${m.now.arrival}. Your coach, berth and fare are the same.`;
    if (m.uid && !m.uid.startsWith("counter:")) await createNotification(m.uid, { type: "ANNOUNCEMENT", title: `New timings on your ticket ${m.reference}`, body, bookingId: m.id }).catch(() => undefined);
    if (!m.confirmed) continue;
    const intro = `${m.trainNumber} has new timings. It now leaves ${m.from} on ${formatDateIST(m.now.date)} at ${m.now.departure} (it was ${formatDateIST(m.was.date)}, ${m.was.departure}) and reaches ${m.to} at ${m.now.arrival} (it was ${m.was.arrival}). Your PNR, coach, berth and fare are the same.`;
    const r = await deliverTicket(m.id, { title: "New timings for your train", intro }).catch(() => null);
    if (r && "email" in r && r.email === "SENT") emailed++;
  }
  if (known === null || moves.length) await writeAudit(ctx, { action: "timetable.realDistances", entityType: "appSettings", entityId: "timetable", after: { realFrom: from, ticketsMoved: moved, emailed } });
  return { moved, emailed };
}
