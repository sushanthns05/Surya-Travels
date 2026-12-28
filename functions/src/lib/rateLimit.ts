import { db, runTransactionOn } from "./firebase";
import { fail } from "./errors";
import { createHash } from "node:crypto";

/**
 * Fixed-window rate limiter backed by Firestore (transactional, so it works across instances).
 * Keys are hashed so IP addresses are not stored in clear text.
 */
export async function enforceRateLimit(key: string, limit: number, windowSec: number, now = Date.now()): Promise<void> {
  if (process.env.DISABLE_RATE_LIMIT === "true") return;
  const id = createHash("sha256").update(key).digest("hex").slice(0, 40);
  const ref = db().collection("rateLimits").doc(id);
  const windowStart = Math.floor(now / (windowSec * 1000)) * windowSec * 1000;
  const allowed = await runTransactionOn(`rate:${id}`, async (tx) => {
    const snap = await tx.get(ref);
    const d = snap.data() as { windowStart: number; count: number } | undefined;
    if (!d || d.windowStart !== windowStart) {
      tx.set(ref, { windowStart, count: 1, expiresAt: new Date(windowStart + windowSec * 2000) });
      return true;
    }
    if (d.count >= limit) return false;
    tx.update(ref, { count: d.count + 1 });
    return true;
  });
  if (!allowed) fail("resource-exhausted", "Too many requests. Please wait a moment and try again.");
}
