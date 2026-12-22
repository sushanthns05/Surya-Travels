/** Tells the passengers of one run about a delay reported by operations, or that the run is cancelled. */
import type { DocumentData } from "firebase-admin/firestore";
import { db } from "../lib/firebase";
import { getRetimeFrom } from "../lib/timetable";
import { boardingOf, getStation, IST_OFFSET_MIN, istToEpoch, trainOn, type Train } from "../shared";
import { createNotification } from "./service";
import type { PushAlert } from "./pushText";

type Alert = { type: "DELAY" | "BOOKING_STATUS"; title: string; body: string; push: PushAlert };
const AT_ONCE = 20;
const fmtTimeIST = (epoch: number) => new Date(epoch + IST_OFFSET_MIN * 60_000).toISOString().slice(11, 16);

async function passengersOf(run: { trainId: string; startDate: string } | { busId: string; date: string }): Promise<{ id: string; b: DocumentData }[]> {
  const bookings = db().collection("bookings");
  const q = "trainId" in run ? bookings.where("journey.trainId", "==", run.trainId).where("journey.startDate", "==", run.startDate) : bookings.where("journey.busId", "==", run.busId).where("journey.journeyDate", "==", run.date);
  return (await q.get()).docs.map((d) => ({ id: d.id, b: d.data() })).filter(({ b }) => b.status === "CONFIRMED");
}

async function tell(list: { id: string; b: DocumentData }[], make: (b: DocumentData) => Alert | null): Promise<number> {
  const todo = list.flatMap(({ id, b }) => {
    const a = make(b);
    return a ? [{ id, uid: String(b.uid), a }] : [];
  });
  for (let i = 0; i < todo.length; i += AT_ONCE) await Promise.all(todo.slice(i, i + AT_ONCE).map(({ id, uid, a }) => createNotification(uid, { ...a, bookingId: id })));
  return todo.length;
}

/**
 * Whether a new delay is worth an alert: the first time it reaches the limit, each time it then changes by that much,
 * and when the train is on time again. `alerted` is the delay passengers were last told about.
 */
export function delayAlertDue(minutes: number, alerted: number, step: number): boolean {
  if (minutes === 0) return alerted > 0;
  return Math.abs(minutes - alerted) >= step && (minutes >= step || alerted > 0);
}

const late = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`);
function delayAlert(ref: string, service: string, minutes: number, at: string, epoch: number): Alert {
  const time = fmtTimeIST(epoch);
  if (!minutes) return { type: "DELAY", title: `${service} is no longer late`, body: `It is running to the timetable again. Ticket ${ref}.`, push: { kind: "onTime", ref, service } };
  return { type: "DELAY", title: `${service} is running ${late(minutes)} late`, body: `It is now expected at ${at} at ${time}. Ticket ${ref}.`, push: { kind: "delay", ref, service, minutes, at, time } };
}

export async function notifyTrainDelay(train: Train, startDate: string, minutes: number, fromStation: string, now: number): Promise<number> {
  const stops = trainOn(train, startDate, await getRetimeFrom()).stops;
  const idx = (code: string) => stops.findIndex((s) => s.code === code);
  const from = idx(fromStation);
  const epoch = (i: number, at: string | null) => istToEpoch(startDate, at ?? "00:00", stops[i]!.dayOffset) + minutes * 60_000;
  return tell(await passengersOf({ trainId: train.id, startDate }), (b) => {
    const board = idx(boardingOf(b.journey).code);
    const end = idx(String(b.journey.to));
    if (board < 0 || end < from) return null; // got off before the delay began
    const service = `${train.number} ${train.name}`;
    const name = (i: number) => getStation(stops[i]!.code)?.name ?? stops[i]!.code;
    const leaves = epoch(board, stops[board]!.departure);
    if (board >= from && leaves > now) return delayAlert(b.reference, service, minutes, name(board), leaves);
    const arrives = epoch(end, stops[end]!.arrival);
    return arrives > now ? delayAlert(b.reference, service, minutes, name(end), arrives) : null;
  });
}

export async function notifyBusDelay(bus: { id: string; fleetNo: string }, date: string, minutes: number, now: number): Promise<number> {
  return tell(await passengersOf({ busId: bus.id, date }), (b) => {
    const j = b.journey;
    const leaves = Number(j.departureEpoch) + minutes * 60_000;
    const arrives = Number(j.arrivalEpoch) + minutes * 60_000;
    const service = `Bus ${bus.fleetNo}`;
    if (leaves > now) return delayAlert(b.reference, service, minutes, String(j.boardingPoint?.name ?? j.fromCity), leaves);
    return arrives > now ? delayAlert(b.reference, service, minutes, String(j.droppingPoint?.name ?? j.toCity), arrives) : null;
  });
}

export async function notifyRunCancelled(run: { trainId: string; startDate: string } | { busId: string; date: string }, service: string, claims: boolean): Promise<number> {
  const claim = claims && "trainId" in run;
  return tell(await passengersOf(run), (b) => {
    const date = String(b.journey.journeyDate);
    return {
      type: "BOOKING_STATUS",
      title: `${service} on ${date.split("-").reverse().join("/")} is cancelled`,
      body: `Your ticket ${b.reference} can't be used for this journey. ${claim ? "Open the ticket and choose Claim a refund." : "Please contact Surya support about your refund."}`,
      push: { kind: "runCancelled", ref: b.reference, service, date, claim },
    };
  });
}
