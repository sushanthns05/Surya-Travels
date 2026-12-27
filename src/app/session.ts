/**
 * How long a sign-in lasts. Firebase keeps it only for this tab or app window (closing it signs out), and this signs
 * it out after an hour even if the app stays open. A payment in progress gets up to 15 more minutes to finish.
 */
const KEY = "surya-session";
export const SESSION_MS = 60 * 60_000;
export const WARN_MS = 2 * 60_000;
export const PAYMENT_GRACE_MS = 15 * 60_000;

/** Pages where signing out would cut a payment short. */
const PAYING = [/^\/checkout\//, /^\/payment\//, /^\/flights\/(book|pay)\//];
export const payingNow = (path = location.pathname) => PAYING.some((r) => r.test(path));

export function startSession(uid: string, at = Date.now()) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ uid, at }));
  } catch {
    // Without session storage the hour counts from when this page opened.
  }
}

/** When this account's sign-in started; a sign-in from before this was counted starts now. */
export function sessionStart(uid: string): number {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { uid: string; at: number } | null;
    if (s?.uid === uid && typeof s.at === "number" && s.at <= Date.now()) return s.at;
  } catch {
    // Starts again below.
  }
  const now = Date.now();
  startSession(uid, now);
  return now;
}

/** What happens now: nothing, a warning (with the time left), or sign out. */
export function sessionState(start: number, now = Date.now(), path?: string): { kind: "ok" } | { kind: "warn"; leftMs: number } | { kind: "end" } {
  const end = start + SESSION_MS;
  if (now >= end) return payingNow(path) && now < end + PAYMENT_GRACE_MS ? { kind: "ok" } : { kind: "end" };
  if (now >= end - WARN_MS) return { kind: "warn", leftMs: end - now };
  return { kind: "ok" };
}
