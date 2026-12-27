import { onCall, onRequest, type CallableRequest } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { setGlobalOptions } from "firebase-functions/v2";
import { defineSecret } from "firebase-functions/params";
import { logger } from "firebase-functions";
import { REGION, ROLE_CLAIM, BLOCK_CLAIM } from "./lib/firebase";
import { dispatch, type OpMap } from "./lib/dispatcher";
import { toHttpsError } from "./lib/errors";
import type { CallContext } from "./lib/context";
import { adminOps, customerOps, paymentOps, publicOps } from "./api";
import { expireStaleBookings } from "./bookings/service";
import { handleRazorpayWebhook } from "./payments/service";
import { ADMIN_ROLES, type AdminRole } from "./shared";

setGlobalOptions({ region: REGION, maxInstances: 10, memory: "256MiB" });

const enforceAppCheck = process.env.ENFORCE_APP_CHECK === "true";
const razorpayEnabled = process.env.PAYMENT_MODE === "razorpay";

// Razorpay secrets live in Secret Manager and are only bound when online payments are enabled.
const RAZORPAY_KEY_SECRET = defineSecret("RAZORPAY_KEY_SECRET");
const RAZORPAY_WEBHOOK_SECRET = defineSecret("RAZORPAY_WEBHOOK_SECRET");
const paymentSecrets = razorpayEnabled ? [RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET] : [];

export function contextFrom(req: Pick<CallableRequest, "auth" | "rawRequest">): CallContext {
  const t = req.auth?.token;
  const claimRole = t?.[ROLE_CLAIM] as string | undefined;
  const role = claimRole && (ADMIN_ROLES as string[]).includes(claimRole) ? (claimRole as AdminRole) : null;
  return {
    uid: req.auth?.uid ?? null,
    email: (t?.email as string | undefined) ?? null,
    emailVerified: t?.email_verified === true,
    role,
    blocked: t?.[BLOCK_CLAIM] === true,
    authTime: typeof t?.auth_time === "number" ? t.auth_time : undefined,
    signInProvider: (t?.firebase as { sign_in_provider?: string } | undefined)?.sign_in_provider,
    ip: req.rawRequest?.ip ?? null,
    now: Date.now(),
  };
}

function callable(ops: OpMap, opts: { secrets?: typeof paymentSecrets } = {}) {
  return onCall({ enforceAppCheck, secrets: opts.secrets ?? [], cors: true }, async (req) => {
    const ctx = contextFrom(req);
    try {
      return await dispatch(ops, ctx, req.data);
    } catch (err) {
      const op = typeof req.data === "object" && req.data && "op" in req.data ? String((req.data as { op: unknown }).op) : "unknown";
      throw toHttpsError(err, op);
    }
  });
}

/** Search & lookups (no sign-in). */
export const publicApi = callable(publicOps);
/** Signed-in customer operations: seat holds, quotes, bookings, cancellations. */
export const customerApi = callable(customerOps);
/** Payment orders, verification and demo payments. */
export const paymentApi = callable(paymentOps, { secrets: paymentSecrets });
/** Administration — role enforced per operation from server-controlled custom claims. */
export const adminApi = callable(adminOps, { secrets: paymentSecrets });

/** Razorpay webhook (payment.captured / payment.failed / refund.*). Signature-verified over the raw body. */
export const razorpayWebhook = onRequest({ secrets: paymentSecrets, cors: false }, async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).send("method not allowed");
    return;
  }
  try {
    const out = await handleRazorpayWebhook(req.rawBody, req.header("x-razorpay-signature") ?? undefined);
    res.status(out.status).send(out.message);
  } catch (e) {
    logger.error("Webhook processing failed", { err: (e as Error).message });
    res.status(500).send("error");
  }
});

/** Releases expired seat holds and expires unpaid bookings (also enforced lazily inside transactions). */
export const releaseExpiredSeatHolds = onSchedule({ schedule: "every 5 minutes", timeZone: "Asia/Kolkata" }, async () => {
  const r = await expireStaleBookings();
  if (r.bookings || r.holds) logger.info("Expired stale reservations", r);
});
