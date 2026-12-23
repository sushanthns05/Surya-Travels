/**
 * Duffel webhook. The signature is checked over the raw body, and the event is only a hint to look: the booking is
 * updated from the order read back from Duffel, so an old or repeated event can do no harm.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { db } from "../lib/firebase";
import { applyOrder } from "./bookings";
import { flightProvider } from "./search";
import { env } from "./settings";

export function validDuffelSignature(raw: Buffer, header: string | undefined, secret: string): boolean {
  const parts = Object.fromEntries((header ?? "").split(",").map((p) => p.trim().split("=", 2) as [string, string]));
  if (!parts.t || !parts.v1) return false;
  const want = Buffer.from(createHmac("sha256", secret).update(`${parts.t}.`).update(raw).digest("hex"));
  const got = Buffer.from(parts.v1.toLowerCase());
  return want.length === got.length && timingSafeEqual(want, got);
}

export async function handleDuffelWebhook(raw: Buffer, signature: string | undefined): Promise<{ status: number; message: string }> {
  const secret = env("DUFFEL_WEBHOOK_SECRET");
  if (!secret) return { status: 503, message: "webhook not configured" };
  if (!validDuffelSignature(raw, signature, secret)) return { status: 401, message: "invalid signature" };
  const e = JSON.parse(raw.toString("utf8")) as { id?: string; type?: string; idempotency_key?: string; data?: { object?: { id?: string; order_id?: string } } };
  const key = String(e.idempotency_key ?? e.id ?? "").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 100);
  const o = e.data?.object;
  const orderId = o?.order_id ?? (o?.id?.startsWith("ord_") ? o.id : undefined);
  if (!key) return { status: 400, message: "no event id" };
  const seen = db().collection("flightWebhookEvents").doc(key);
  if ((await seen.get()).exists) return { status: 200, message: "already handled" };
  const p = flightProvider();
  let result = "ignored";
  if (orderId && p) {
    const order = await p.getOrder(orderId);
    const id = order.metadata.surya_booking;
    const b = id ? await db().collection("flightBookings").doc(id).get() : null;
    // A cancellation made here is finished by the cancelling request itself.
    if (b?.exists && ["ORDERING", "NEEDS_REVIEW", "CONFIRMED"].includes(b.data()!.status) && !(e.type ?? "").startsWith("order_cancellation")) {
      await applyOrder(id!, order);
      result = "applied";
    }
  }
  await seen.set({ type: e.type ?? null, orderId: orderId ?? null, result, createdAt: FieldValue.serverTimestamp() });
  return { status: 200, message: result };
}
