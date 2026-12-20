import { useEffect, useRef } from "react";
import { io, type Socket } from "socket.io-client";
import { auth } from "@/firebase/config";
import { TRACKING_API_BASE } from "./tracking";

/** A train run (trainId + start date) or bus trip (busId + journey date) a page shows Tatkal for. */
export interface LiveRun {
  mode: "train" | "bus";
  id: string;
  date: string;
}
export type TatkalEvent =
  | "tatkal:availability"
  | "tatkal:seat-held"
  | "tatkal:seat-released"
  | "tatkal:sold-out"
  | "tatkal:booking-open"
  | "tatkal:booking-closed"
  | "tatkal:booking-confirmed"
  | "tatkal:waitlist-update"
  | "booking:updated";
const EVENTS: TatkalEvent[] = ["tatkal:availability", "tatkal:seat-held", "tatkal:seat-released", "tatkal:sold-out", "tatkal:booking-open", "tatkal:booking-closed", "tatkal:booking-confirmed", "tatkal:waitlist-update", "booking:updated"];

let shared: Promise<Socket> | null = null;
let users = 0;

/** One socket for the whole site, signed in when the customer is (for their own booking updates). */
function socket(): Promise<Socket> {
  shared ??= (async () => {
    const token = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => null) : null;
    return io(TRACKING_API_BASE, { transports: ["websocket", "polling"], auth: token ? { token } : {}, reconnection: true });
  })();
  return shared;
}

/**
 * Live Tatkal updates for the runs a page shows. `onEvent` gets every event (availability, seats held or freed,
 * sold out, opened, closed, and the customer's own booking updates); pages usually just reload their data.
 */
export function useTatkalLive(runs: LiveRun[], onEvent: (event: TatkalEvent, payload: unknown) => void, enabled = true): void {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const keyOf = runs.map((r) => `${r.mode}:${r.id}:${r.date}`).sort().join("|");
  useEffect(() => {
    if (!enabled) return;
    let s: Socket | null = null;
    let stopped = false;
    const list = keyOf ? keyOf.split("|").map((k) => { const [mode, id, date] = k.split(":"); return { mode, id, date } as LiveRun; }) : [];
    const listeners = EVENTS.map((e) => [e, (p: unknown) => handler.current(e, p)] as const);
    const watch = () => s?.emit("tatkal:watch", { runs: list });
    users++;
    void socket().then((sock) => {
      if (stopped) return;
      s = sock;
      for (const [e, fn] of listeners) sock.on(e, fn);
      sock.on("connect", watch);
      if (sock.connected) watch();
    });
    return () => {
      stopped = true;
      users--;
      if (s) {
        for (const [e, fn] of listeners) s.off(e, fn);
        s.off("connect", watch);
        if (list.length) s.emit("tatkal:unwatch", { runs: list });
        if (users === 0) {
          s.close();
          shared = null;
        }
      }
    };
  }, [keyOf, enabled]);
}
