/**
 * Alerts to phones and browsers through Firebase Cloud Messaging. Customers switch them on for each device; the
 * device's token is stored under a hash of itself, so it belongs to whoever signed in on that device last.
 */
import { createHash } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { getMessaging, type TokenMessage } from "firebase-admin/messaging";
import type { CallContext } from "../lib/context";
import { db } from "../lib/firebase";
import { getSettings } from "../lib/settings";
import { LANGS, type Lang } from "../shared";
import { pushText, type PushAlert } from "./pushText";

export type PushPlatform = "web" | "android";
const MAX_DEVICES = 10;
const TTL_SECONDS = 6 * 3600; // a delay or chart from yesterday is of no use
const tokens = () => db().collection("pushTokens");
const idOf = (token: string) => createHash("sha256").update(token).digest("hex");

interface Device {
  uid: string;
  token: string;
  platform: PushPlatform;
  lang: Lang;
  seenAt: number;
}

export async function savePushToken(ctx: CallContext, input: { token: string; platform: PushPlatform; lang: Lang }) {
  await tokens().doc(idOf(input.token)).set({ uid: ctx.uid, token: input.token, platform: input.platform, lang: input.lang, seenAt: ctx.now, updatedAt: FieldValue.serverTimestamp() });
  // Old devices drop off the end of the list.
  const mine = (await tokens().where("uid", "==", ctx.uid).get()).docs.sort((a, b) => (b.data().seenAt ?? 0) - (a.data().seenAt ?? 0));
  for (const d of mine.slice(MAX_DEVICES)) await d.ref.delete();
  return { ok: true };
}

/** Only the owner can remove a device; an unknown token is not an error. */
export async function removePushToken(ctx: CallContext, token: string) {
  const ref = tokens().doc(idOf(token));
  if ((await ref.get()).data()?.uid === ctx.uid) await ref.delete();
  return { ok: true };
}

type SendResult = { ok: boolean; code?: string };
export type PushSender = (messages: TokenMessage[]) => Promise<SendResult[]>;
const firebaseSender: PushSender = async (messages) => (await getMessaging().sendEach(messages)).responses.map((r) => ({ ok: r.success, code: r.error?.code }));
/** Nothing leaves the computer while the app runs on the local emulators. */
let sender: PushSender | null = process.env.FIRESTORE_EMULATOR_HOST ? null : firebaseSender;
/** For tests. */
export const setPushSender = (s: PushSender | null) => { sender = s; };

const GONE = new Set(["messaging/registration-token-not-registered", "messaging/invalid-registration-token"]);

export function messageFor(d: Pick<Device, "token" | "platform" | "lang">, alert: PushAlert, bookingId: string | undefined): TokenMessage {
  const { title, body } = pushText(alert, LANGS.includes(d.lang) ? d.lang : "en");
  const url = bookingId ? `/booking/confirmation/${bookingId}` : "/account/notifications";
  // A newer alert of the same kind for the same ticket replaces the older one on the screen.
  const tag = `${alert.kind === "onTime" ? "delay" : alert.kind}-${alert.ref}`;
  if (d.platform === "android")
    return { token: d.token, notification: { title, body }, data: { url }, android: { priority: "high", ttl: TTL_SECONDS * 1000, notification: { channelId: "travel", tag } } };
  return { token: d.token, data: { title, body, url, tag }, webpush: { headers: { TTL: String(TTL_SECONDS), Urgency: "high" } } };
}

/** Never throws: the in-app notification and email have the same news. Returns the devices reached. */
export async function sendPush(uid: string, alert: PushAlert, bookingId?: string): Promise<number> {
  try {
    if (!sender || !(await getSettings()).booking.pushAlerts) return 0;
    const devices = (await tokens().where("uid", "==", uid).get()).docs;
    if (!devices.length) return 0;
    const results = await sender(devices.map((d) => messageFor(d.data() as Device, alert, bookingId)));
    // Devices that uninstalled the app or withdrew permission are forgotten.
    await Promise.all(results.map((r, i) => (!r.ok && GONE.has(r.code ?? "") ? devices[i]!.ref.delete() : undefined)));
    const failed = results.filter((r) => !r.ok && !GONE.has(r.code ?? ""));
    if (failed.length) console.warn(`[push] ${failed.length} of ${results.length} not sent: ${failed[0]!.code ?? "unknown error"}`);
    return results.filter((r) => r.ok).length;
  } catch (e) {
    console.warn("[push] not sent:", (e as Error).message);
    return 0;
  }
}
