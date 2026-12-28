/**
 * PINs and passwords have to be changed every 50 days, and the last 3 cannot be used again.
 *
 * Firebase keeps the password itself but tells neither its age nor the ones before, so one record per account
 * (`signInSecrets/{uid}`, only the server can read it) keeps when it was set and a salted scrypt hash of the last three.
 * PINs belong to a device; their history belongs to the account, so setting a device up again does not get around it.
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { adminAuth, db, runTransactionOn } from "../lib/firebase";
import { fail } from "../lib/errors";
import type { CallContext } from "../lib/context";
import { SECRET_HISTORY, SECRET_MAX_AGE_MS } from "../shared/pin";

interface Used { salt: string; hash: string; at: number }
interface Secrets {
  uid: string;
  /** Newest first, at most three. */
  pins: Used[];
  passwords: Used[];
  /** When the 50 days of the password started; null for accounts without one. */
  passwordAt: number | null;
  /** The password now in use is one of the older ones (a reset by email lets that through). */
  passwordReused: boolean;
}

/** Changing the password needs a sign-in with the old one just before. */
const FRESH_PASSWORD_S = 10 * 60;
export const PIN_USED = "You used this PIN recently. Choose one that is different from your last 3.";
export const PASSWORD_USED = "You used this password recently. Choose one that is different from your last 3.";

export const expired = (setAt: number, now: number) => now - setAt >= SECRET_MAX_AGE_MS;

export function scrypt(text: string, salt: Buffer): Promise<Buffer> {
  return new Promise((ok, no) => scryptCb(text, salt, 32, { N: 16384, r: 8, p: 1 }, (e, key) => (e ? no(e) : ok(key))));
}
async function seal(text: string, at: number): Promise<Used> {
  const salt = randomBytes(16);
  return { salt: salt.toString("base64url"), hash: (await scrypt(text, salt)).toString("base64url"), at };
}
/** Which of the used ones this is; -1 when none. */
async function find(used: Used[], text: string): Promise<number> {
  for (const [i, u] of used.entries()) {
    if (timingSafeEqual(await scrypt(text, Buffer.from(u.salt, "base64url")), Buffer.from(u.hash, "base64url"))) return i;
  }
  return -1;
}
const keep = (used: Used[]) => used.slice(0, SECRET_HISTORY);

/** Reads and changes the account's record; one change at a time for each account. */
function withSecrets<T>(uid: string, work: (s: Secrets) => Promise<T>): Promise<T> {
  const ref = db().collection("signInSecrets").doc(uid);
  return runTransactionOn(`secrets:${uid}`, async (tx) => {
    const snap = await tx.get(ref);
    const s: Secrets = { pins: [], passwords: [], passwordAt: null, passwordReused: false, ...(snap.data() as Partial<Secrets> | undefined), uid };
    const before = JSON.stringify(s);
    const result = await work(s);
    if (JSON.stringify(s) !== before) tx.set(ref, s);
    return result;
  });
}

/**
 * Notes a new PIN and gives back when its 50 days started. `current` is the device's PIN until now, if it has one.
 * The account's newest PIN may be used on a second device too, but keeps its date there.
 */
export function noteNewPin(uid: string, pin: string, now: number, current?: { pin: string; at: number }): Promise<number> {
  const text = (p: string) => `pin:${uid}:${p}`;
  return withSecrets(uid, async (s) => {
    if (current) {
      if (current.pin === pin) fail("invalid-argument", PIN_USED);
      // PINs set before the history was kept.
      if ((await find(s.pins, text(current.pin))) < 0) s.pins = keep([...s.pins, await seal(text(current.pin), current.at)].sort((a, b) => b.at - a.at));
    }
    const at = await find(s.pins, text(pin));
    if (at === 0 && !expired(s.pins[0]!.at, now)) return s.pins[0]!.at;
    if (at >= 0) fail("invalid-argument", PIN_USED);
    s.pins = keep([await seal(text(pin), now), ...s.pins]);
    return now;
  });
}

export interface PasswordState { due: "old" | "reused" | null; by: number | null }
const passwordState = (s: Secrets, now: number): PasswordState => ({
  due: s.passwordAt === null ? null : s.passwordReused ? "reused" : expired(s.passwordAt, now) ? "old" : null,
  by: s.passwordAt === null ? null : s.passwordAt + SECRET_MAX_AGE_MS,
});
const passwordText = (uid: string, password: string) => `password:${uid}:${password}`;

/**
 * After signing in: must the password be changed? `password` is the one just used to sign in, when it was. That is how
 * a password set by the reset email is noticed. Passwords from before this rule count from the first sign-in after it.
 */
export function checkPassword(ctx: CallContext, password?: string): Promise<PasswordState> {
  const uid = ctx.uid!;
  return withSecrets(uid, async (s) => {
    if (password) {
      const at = await find(s.passwords, passwordText(uid, password));
      if (at < 0) {
        const first = !s.passwords.length;
        const since = first ? (s.passwordAt ?? ctx.now) : ctx.now;
        s.passwords = keep([await seal(passwordText(uid, password), since), ...s.passwords]);
        s.passwordAt = since;
        s.passwordReused = false;
      } else if (at > 0) {
        s.passwords = [s.passwords[at]!, ...s.passwords.filter((_, i) => i !== at)];
        s.passwordReused = true;
      }
    } else if (s.passwordAt === null && (await adminAuth().getUser(uid)).providerData.some((p) => p.providerId === "password")) {
      s.passwordAt = ctx.now;
    }
    return passwordState(s, ctx.now);
  });
}

/** Changes the password, straight after signing in with the old one, which checkPassword() has then noted. */
export function changePassword(ctx: CallContext, password: string): Promise<PasswordState> {
  const uid = ctx.uid!;
  if (ctx.signInProvider !== "password" || !ctx.authTime || ctx.now / 1000 - ctx.authTime > FRESH_PASSWORD_S) fail("failed-precondition", "Enter your current password again.");
  return withSecrets(uid, async (s) => {
    if (!s.passwords.length) fail("failed-precondition", "Enter your current password again.");
    if ((await find(s.passwords, passwordText(uid, password))) >= 0) fail("invalid-argument", PASSWORD_USED);
    const next = await seal(passwordText(uid, password), ctx.now);
    await adminAuth().updateUser(uid, { password });
    s.passwords = keep([next, ...s.passwords]);
    s.passwordAt = ctx.now;
    s.passwordReused = false;
    return passwordState(s, ctx.now);
  });
}
