/**
 * Live booking activity shown on the home page. Built only from real confirmed bookings and holds no personal
 * data: just the route, the train or operator, how many travellers and when.
 */
import { onInvalidate } from "../lib/catalogCache";
import { FieldValue } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { db } from "../lib/firebase";
import { todayIST } from "../shared";

export interface ActivityItem {
  mode: "train" | "bus";
  from: string;
  to: string;
  service: string;
  travellers: number;
  at: number;
}

export async function recordBookingActivity(item: ActivityItem): Promise<void> {
  try {
    const batch = db().batch();
    batch.set(db().collection("publicActivity").doc(), item);
    batch.set(db().collection("stats").doc(`bookings-${todayIST(item.at)}`), { date: todayIST(item.at), bookings: FieldValue.increment(1), travellers: FieldValue.increment(item.travellers) }, { merge: true });
    await batch.commit();
  } catch (e) {
    logger.warn("Activity record failed", { err: (e as Error).message });
  }
}

let cache: { at: number; value: { today: { bookings: number; travellers: number }; recent: ActivityItem[] } } | null = null;
onInvalidate(() => (cache = null));

/** Today's confirmed bookings and the latest few from the last 24 hours. Cached for 30 s. */
export async function getLiveActivity(now = Date.now()) {
  if (cache && now - cache.at < 30_000) return cache.value;
  const [stat, recent] = await Promise.all([
    db().collection("stats").doc(`bookings-${todayIST(now)}`).get(),
    db().collection("publicActivity").where("at", ">=", now - 24 * 3_600_000).orderBy("at", "desc").limit(8).get(),
  ]);
  const value = {
    today: { bookings: (stat.data()?.bookings as number) ?? 0, travellers: (stat.data()?.travellers as number) ?? 0 },
    recent: recent.docs.map((d) => d.data() as ActivityItem),
  };
  cache = { at: now, value };
  return value;
}
