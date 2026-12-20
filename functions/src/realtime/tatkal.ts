/**
 * Live Tatkal updates over the existing Socket.IO server.
 *
 * Clients join rooms for the runs they are looking at ("tatkal:watch") and get, with no personal data:
 *   tatkal:availability   fresh Tatkal counts after any booking, hold, payment, cancellation or expiry on the run
 *   tatkal:seat-held / tatkal:seat-released   bus seat ids that were just held or freed
 *   tatkal:sold-out       the last Tatkal seat or berth was taken
 *   tatkal:booking-open / tatkal:booking-closed   the Tatkal window opened or closed
 * Signed-in customers are also in their own room and get, for their bookings only:
 *   tatkal:booking-confirmed, tatkal:waitlist-update, booking:updated
 * Nothing is computed unless someone is connected, and updates to one run are batched (300 ms).
 */
import type { Server, Socket } from "socket.io";
import { logger } from "firebase-functions";
import { db } from "../lib/firebase";

let io: Server | null = null;
type Run = { mode: "train" | "bus"; id: string; date: string };
const roomOf = (r: Run) => `tk:${r.mode}:${r.id}:${r.date}`;
const userRoom = (uid: string) => `user:${uid}`;
const pending = new Map<string, Run>();
let flushTimer: NodeJS.Timeout | null = null;
/** Last state sent per room, to notice sold-out and window changes. */
const last = new Map<string, { free: number; status: string; opensAt: number; closesAt: number }>();

const listening = (room: string) => !!io && (io.sockets.adapter.rooms.get(room)?.size ?? 0) > 0;
const anyone = () => !!io && io.engine.clientsCount > 0;

export function registerTatkalSocket(server: Server): void {
  io = server;
  server.on("connection", (socket: Socket) => {
    const uid = (socket.data.user as { uid?: string | null } | undefined)?.uid;
    if (uid) void socket.join(userRoom(uid));
    socket.on("tatkal:watch", (payload: { runs?: Run[] }) => {
      const runs = (payload?.runs ?? []).filter(valid).slice(0, 60);
      for (const r of runs) void socket.join(roomOf(r));
      // Send the current state straight away, so a page that just opened is in sync.
      for (const r of runs) void refresh(r, socket);
    });
    socket.on("tatkal:unwatch", (payload: { runs?: Run[] }) => {
      for (const r of (payload?.runs ?? []).filter(valid)) void socket.leave(roomOf(r));
    });
  });
  // Opening and closing of Tatkal windows are announced as they happen.
  setInterval(() => {
    const now = Date.now();
    for (const [room, s] of last) {
      if (!listening(room)) {
        last.delete(room);
        continue;
      }
      const [, mode, id, date] = room.split(":");
      if ((s.opensAt <= now && s.status === "NOT_OPEN") || (s.closesAt <= now && s.status !== "CLOSED")) touch({ mode: mode as Run["mode"], id: id!, date: date! });
    }
  }, 5_000).unref();
}

function valid(r: Run | undefined): r is Run {
  return !!r && (r.mode === "train" || r.mode === "bus") && /^[A-Za-z0-9_-]{1,64}$/.test(r.id ?? "") && /^\d{4}-\d{2}-\d{2}$/.test(r.date ?? "");
}

/** Marks a run as changed; listeners get fresh availability shortly. */
export function touch(run: Run): void {
  if (!anyone() || !valid(run)) return;
  pending.set(roomOf(run), run);
  flushTimer ??= setTimeout(() => {
    flushTimer = null;
    const runs = [...pending.values()];
    pending.clear();
    for (const r of runs) if (listening(roomOf(r))) void refresh(r);
  }, 300);
}

async function refresh(run: Run, only?: Socket): Promise<void> {
  try {
    const { tatkalAvailability } = await import("../tatkal/service");
    const a = await tatkalAvailability(run, Date.now());
    const room = roomOf(run);
    const target = only ?? io!.to(room);
    target.emit("tatkal:availability", a);
    const free = a.mode === "bus" ? a.tatkal.free : a.classes.reduce((s, c) => s + c.free, 0);
    const status = a.mode === "bus" ? a.tatkal.status : a.classes.some((c) => c.status !== "CLOSED" && c.status !== "NOT_OPEN") ? "OPEN" : a.classes.every((c) => c.status === "NOT_OPEN") ? "NOT_OPEN" : "CLOSED";
    const opensAt = a.mode === "bus" ? a.tatkal.opensAtEpoch : Math.min(...a.classes.map((c) => c.opensAtEpoch), Infinity);
    const closesAt = a.mode === "bus" ? a.tatkal.closesAtEpoch : Math.min(...a.classes.map((c) => c.closesAtEpoch), Infinity);
    const prev = last.get(room);
    if (!only && prev) {
      if (prev.free > 0 && free === 0 && status !== "NOT_OPEN") io!.to(room).emit("tatkal:sold-out", { ...run });
      if (prev.status === "NOT_OPEN" && status !== "NOT_OPEN") io!.to(room).emit("tatkal:booking-open", { ...run });
      if (prev.status !== "CLOSED" && status === "CLOSED") io!.to(room).emit("tatkal:booking-closed", { ...run });
    }
    last.set(room, { free, status, opensAt, closesAt });
  } catch (e) {
    logger.warn("Tatkal live update failed", { ...run, err: (e as Error).message });
  }
}

/** Bus seats were held or freed on a trip. */
export function seatsChanged(busId: string, date: string, kind: "held" | "released", seatIds: string[]): void {
  if (!anyone() || !seatIds.length) return;
  const run: Run = { mode: "bus", id: busId, date };
  if (listening(roomOf(run))) io!.to(roomOf(run)).emit(kind === "held" ? "tatkal:seat-held" : "tatkal:seat-released", { busId, date, seatIds });
  touch(run);
}

/** A booking changed (created, paid, cancelled, expired): refresh its run and tell its owner. */
export async function bookingChanged(bookingId: string): Promise<void> {
  if (!anyone()) return;
  try {
    const b = (await db().collection("bookings").doc(bookingId).get()).data();
    if (!b) return;
    const j = b.journey ?? {};
    if (b.mode === "train") touch({ mode: "train", id: j.trainId, date: j.startDate });
    else touch({ mode: "bus", id: j.busId, date: j.journeyDate });
    if (b.uid && listening(userRoom(b.uid))) {
      const summary = { bookingId, reference: b.reference, status: b.status, paymentStatus: b.paymentStatus, quota: j.quota ?? "GN" };
      io!.to(userRoom(b.uid)).emit("booking:updated", summary);
      if (b.status === "CONFIRMED" && j.quota === "TQ") io!.to(userRoom(b.uid)).emit("tatkal:booking-confirmed", summary);
    }
  } catch (e) {
    logger.warn("Booking live update failed", { bookingId, err: (e as Error).message });
  }
}

/** RAC/waitlist positions moved for a customer's booking. */
export function waitlistMoved(uid: string, bookingId: string, reference: string, changes: string[]): void {
  if (listening(userRoom(uid))) io!.to(userRoom(uid)).emit("tatkal:waitlist-update", { bookingId, reference, changes });
}
