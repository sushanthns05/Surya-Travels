/**
 * PIN and fingerprint sign-in.
 *
 * The app signs people out when it is closed and after an hour. To come back in they use the PIN, or the fingerprint
 * (a passkey), set up on that device. The server checks either, then gives the app a sign-in token for the account.
 *
 * Each device gets an id and a random device key, kept only on the device: a PIN alone never signs anyone in from
 * another device. A PIN lasts 50 days (secrets.ts); then neither it nor the fingerprint signs in until a new PIN is
 * chosen. Five wrong PINs in a row turn PIN sign-in off on that device; the email and password still work.
 */
import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from "node:crypto";
import { adminAuth, db, runTransactionOn } from "../lib/firebase";
import { fail } from "../lib/errors";
import type { CallContext } from "../lib/context";
import { easyPin, PIN_PATTERN, SECRET_MAX_AGE_DAYS, SECRET_MAX_AGE_MS } from "../shared/pin";
import { expired, noteNewPin, scrypt } from "./secrets";

export const MAX_PIN_TRIES = 5;
const MAX_DEVICES = 5;
const CHALLENGE_MS = 3 * 60_000;
/**
 * The challenge for the next fingerprint sign-in is given out ahead and kept on the device, so the sensor can be asked
 * for at once, also while the server is still starting. It is random, for one device, and works once.
 */
const NEXT_CHALLENGE_MS = 30 * 86_400_000;
const RENEW_CHALLENGE_MS = 86_400_000;
/** Setting up a new device needs a sign-in with the password (or Google) in the last 15 minutes. */
const FRESH_SIGN_IN_S = 15 * 60;
const COLLECTION = "quickSignIns";

type Alg = -7 | -257;
interface Device {
  uid: string;
  keyHash: string;
  pinSalt: string;
  pinHash: string;
  pinLength: number;
  /** When the PIN was chosen; missing on devices set up before PINs had to be changed. */
  pinSetAt?: number;
  passkey: { id: string; key: string; alg: Alg } | null;
  challenge: { value: string; purpose: "create" | "get"; expiresAt: number } | null;
  failures: number;
  createdAt: number;
  usedAt: number;
}

export const NOT_SET_UP = "PIN sign-in is not set up on this device. Sign in with your email and password.";

const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest();
const b64url = (b: Buffer) => b.toString("base64url");
const sameText = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
async function pinMatches(d: Device, deviceId: string, pin: string): Promise<boolean> {
  const got = await scrypt(`${deviceId}:${pin}`, Buffer.from(d.pinSalt, "base64url"));
  const want = Buffer.from(d.pinHash, "base64url");
  return got.length === want.length && timingSafeEqual(got, want);
}
async function sealPin(deviceId: string, pin: string) {
  const salt = randomBytes(16);
  return { pinSalt: b64url(salt), pinHash: b64url(await scrypt(`${deviceId}:${pin}`, salt)), pinLength: pin.length };
}

const pinSetAt = (d: Device) => d.pinSetAt ?? d.createdAt;
const pinExpired = (d: Device, now: number) => expired(pinSetAt(d), now);

export function checkNewPin(pin: string) {
  if (!PIN_PATTERN.test(pin)) fail("invalid-argument", "Use 4 to 6 digits.");
  if (easyPin(pin)) fail("invalid-argument", "This PIN is too easy to guess. Avoid repeated or consecutive digits.");
}

const ref = (deviceId: string) => db().collection(COLLECTION).doc(deviceId);

/** Changes a device's record. One change at a time for each device, so none undoes another (such as the count of wrong PINs). */
const change = (deviceId: string, patch: Partial<Device>) => runTransactionOn(`quick:${deviceId}`, async (tx) => { tx.update(ref(deviceId), patch); });

/** The device's record, if the device key is right. */
async function deviceFor(deviceId: string, deviceKey: string): Promise<Device | null> {
  const snap = await ref(deviceId).get();
  const d = snap.exists ? (snap.data() as Device) : null;
  return d && sameText(d.keyHash, b64url(sha256(deviceKey))) ? d : null;
}

// ───────────── Web addresses a passkey may come from ─────────────
const SITES = ["https://suryatravels.web.app", "https://surya-4f39a.web.app", "https://surya-4f39a.firebaseapp.com"];
/** The origin, if fingerprints made on it are accepted. Developers' own machines are allowed too. */
export function acceptedOrigin(origin: unknown): string | null {
  if (typeof origin !== "string") return null;
  const extra = (process.env.QUICK_SIGNIN_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  try {
    const u = new URL(origin);
    if (u.origin !== origin) return null;
    if ([...SITES, ...extra].includes(origin)) return origin;
    if ((u.hostname === "localhost" || u.hostname === "127.0.0.1") && (u.protocol === "http:" || u.protocol === "https:")) return origin;
  } catch {
    return null;
  }
  return null;
}

interface ClientData { type?: unknown; challenge?: unknown; origin?: unknown }
const clientData = (b64: string): ClientData => {
  try {
    return JSON.parse(Buffer.from(b64, "base64url").toString("utf8")) as ClientData;
  } catch {
    return {};
  }
};
/** The device touched it (bit 0) and checked the person by fingerprint, face or screen lock (bit 2). */
const userVerified = (authData: Buffer) => authData.length >= 37 && (authData[32]! & 0x05) === 0x05;
const rpMatches = (authData: Buffer, origin: string) => authData.subarray(0, 32).equals(sha256(new URL(origin).hostname));

export interface Assertion { credentialId: string; clientDataJSON: string; authenticatorData: string; signature: string }

/** Checks a fingerprint sign-in against the passkey saved for the device and the challenge it was given. */
export function assertionValid(passkey: NonNullable<Device["passkey"]>, challenge: string, a: Assertion): boolean {
  if (a.credentialId !== passkey.id) return false;
  const client = clientData(a.clientDataJSON);
  const origin = acceptedOrigin(client.origin);
  if (client.type !== "webauthn.get" || client.challenge !== challenge || !origin) return false;
  const authData = Buffer.from(a.authenticatorData, "base64url");
  if (!userVerified(authData) || !rpMatches(authData, origin)) return false;
  const signed = Buffer.concat([authData, sha256(Buffer.from(a.clientDataJSON, "base64url"))]);
  try {
    const key = createPublicKey({ key: Buffer.from(passkey.key, "base64"), format: "der", type: "spki" });
    return verify("sha256", signed, key, Buffer.from(a.signature, "base64url"));
  } catch {
    return false;
  }
}

/** The public key of a new passkey, if it is one the server can check. */
export function passkeyKey(spkiB64: string, alg: number): string | null {
  try {
    const key = createPublicKey({ key: Buffer.from(spkiB64, "base64"), format: "der", type: "spki" });
    if (alg === -7 && key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1") return spkiB64;
    if (alg === -257 && key.asymmetricKeyType === "rsa" && (key.asymmetricKeyDetails?.modulusLength ?? 0) >= 2048) return spkiB64;
  } catch {
    return null;
  }
  return null;
}

// ───────────── Operations ─────────────
export type PinResult = { ok: true } | { ok: false; left: number } | { ok: false; off: true };

/** Counts a wrong PIN; the fifth in a row removes PIN sign-in from the device. */
async function wrongPin(deviceId: string): Promise<PinResult> {
  return runTransactionOn(`quick:${deviceId}`, async (tx) => {
    const snap = await tx.get(ref(deviceId));
    if (!snap.exists) return { ok: false as const, off: true as const };
    const failures = ((snap.data() as Device).failures ?? 0) + 1;
    if (failures >= MAX_PIN_TRIES) {
      tx.delete(ref(deviceId));
      return { ok: false as const, off: true as const };
    }
    tx.update(ref(deviceId), { failures });
    return { ok: false as const, left: MAX_PIN_TRIES - failures };
  });
}

/** Checks the PIN of a device the caller holds the key of. */
async function checkPin(deviceId: string, deviceKey: string, pin: string, uid?: string): Promise<{ device: Device } | { result: PinResult }> {
  const d = await deviceFor(deviceId, deviceKey);
  if (!d || (uid && d.uid !== uid)) return { result: { ok: false, off: true } };
  if (!(await pinMatches(d, deviceId, pin))) return { result: await wrongPin(deviceId) };
  if (d.failures) await change(deviceId, { failures: 0 });
  return { device: d };
}

/** Gives the device a new PIN, which may not be one of the last three. */
async function replacePin(deviceId: string, d: Device, currentPin: string, pin: string, now: number) {
  const setAt = await noteNewPin(d.uid, pin, now, { pin: currentPin, at: pinSetAt(d) });
  await change(deviceId, { ...(await sealPin(deviceId, pin)), pinSetAt: setAt, failures: 0 });
}

/** After signing in some other way: must the PIN of this device be changed, and by when. */
export async function pinState(ctx: CallContext, input: { deviceId?: string; deviceKey?: string }): Promise<{ due: boolean; by: number | null }> {
  const d = input.deviceId && input.deviceKey ? await deviceFor(input.deviceId, input.deviceKey) : null;
  if (!d || d.uid !== ctx.uid) return { due: false, by: null };
  return { due: pinExpired(d, ctx.now), by: pinSetAt(d) + SECRET_MAX_AGE_MS };
}

function freshSignIn(ctx: CallContext): boolean {
  const now = Math.floor(ctx.now / 1000);
  return !!ctx.authTime && now - ctx.authTime <= FRESH_SIGN_IN_S && ctx.signInProvider !== "custom";
}

/**
 * Sets the PIN. On a new device this needs a sign-in with the password or Google in the last 15 minutes, and gives back
 * the device id and key; on a device already set up it needs the current PIN.
 */
export async function setUpPin(
  ctx: CallContext,
  input: { pin: string; deviceId?: string; deviceKey?: string; currentPin?: string },
): Promise<{ deviceId: string; deviceKey?: string; pinLength: number } | PinResult> {
  const uid = ctx.uid!;
  checkNewPin(input.pin);
  if (input.deviceId && input.deviceKey && input.currentPin) {
    const got = await checkPin(input.deviceId, input.deviceKey, input.currentPin, uid);
    if ("result" in got) return got.result;
    await replacePin(input.deviceId, got.device, input.currentPin, input.pin, ctx.now);
    return { deviceId: input.deviceId, pinLength: input.pin.length };
  }
  if (!freshSignIn(ctx)) fail("failed-precondition", "For your safety, sign in again with your email and password to set up your PIN.");
  const setAt = await noteNewPin(uid, input.pin, ctx.now);
  const deviceId = b64url(randomBytes(16));
  const deviceKey = b64url(randomBytes(32));
  const mine = await db().collection(COLLECTION).where("uid", "==", uid).get();
  const old = mine.docs.map((s) => ({ id: s.id, usedAt: (s.data() as Device).usedAt ?? 0 })).sort((a, b) => b.usedAt - a.usedAt);
  for (const o of old.slice(MAX_DEVICES - 1)) await ref(o.id).delete();
  const device: Device = {
    uid,
    keyHash: b64url(sha256(deviceKey)),
    ...(await sealPin(deviceId, input.pin)),
    pinSetAt: setAt,
    passkey: null,
    challenge: null,
    failures: 0,
    createdAt: ctx.now,
    usedAt: ctx.now,
  };
  await ref(deviceId).set(device);
  return { deviceId, deviceKey, pinLength: device.pinLength };
}

/** Starts adding the fingerprint: the PIN first, then a challenge for the device to sign. */
export async function startPasskey(ctx: CallContext, input: { deviceId: string; deviceKey: string; pin: string }) {
  const got = await checkPin(input.deviceId, input.deviceKey, input.pin, ctx.uid!);
  if ("result" in got) return got.result;
  const challenge = b64url(randomBytes(32));
  await change(input.deviceId, { challenge: { value: challenge, purpose: "create", expiresAt: ctx.now + CHALLENGE_MS } });
  return { ok: true as const, challenge, userId: b64url(sha256(`surya:${ctx.uid}`).subarray(0, 16)) };
}

/** Saves the new passkey after checking that it answers the challenge, on this site, with the person verified. */
export async function finishPasskey(
  ctx: CallContext,
  input: { deviceId: string; deviceKey: string; credentialId: string; publicKey: string; alg: number; clientDataJSON: string; authenticatorData?: string },
) {
  const d = await deviceFor(input.deviceId, input.deviceKey);
  if (!d || d.uid !== ctx.uid) fail("not-found", NOT_SET_UP);
  const ch = d!.challenge;
  const client = clientData(input.clientDataJSON);
  const origin = acceptedOrigin(client.origin);
  const bad = () => fail("invalid-argument", "The fingerprint was not added. Please try again.");
  if (!ch || ch.purpose !== "create" || ch.expiresAt < ctx.now || client.type !== "webauthn.create" || client.challenge !== ch.value || !origin) bad();
  if (input.authenticatorData) {
    const authData = Buffer.from(input.authenticatorData, "base64url");
    if (!userVerified(authData) || !rpMatches(authData, origin!)) bad();
  }
  const key = passkeyKey(input.publicKey, input.alg);
  if (!key) fail("invalid-argument", "This device cannot use a fingerprint for Surya Travels.");
  await change(input.deviceId, { passkey: { id: input.credentialId, key: key!, alg: input.alg as Alg }, challenge: null });
  return { ok: true as const };
}

export async function removePasskey(ctx: CallContext, input: { deviceId: string; deviceKey: string }) {
  const d = await deviceFor(input.deviceId, input.deviceKey);
  if (d && d.uid === ctx.uid) await change(input.deviceId, { passkey: null, challenge: null });
  return { ok: true as const };
}

const nextChallenge = (now: number) => ({ value: b64url(randomBytes(32)), purpose: "get" as const, expiresAt: now + NEXT_CHALLENGE_MS });
/** For the next fingerprint sign-in, or null without a fingerprint. */
export type Next = { passkeyId: string; challenge: string; challengeUntil: number } | null;

/** Before signing in: is the device still set up, and a challenge for the fingerprint. */
export async function startSignIn(ctx: CallContext, input: { deviceId: string; deviceKey: string }) {
  const d = await deviceFor(input.deviceId, input.deviceKey);
  if (!d) return { ready: false as const };
  let next = d.passkey ? d.challenge : null;
  // The one the device may be using right now stays good.
  if (d.passkey && (next?.purpose !== "get" || next.expiresAt < ctx.now + RENEW_CHALLENGE_MS)) {
    next = nextChallenge(ctx.now);
    await change(input.deviceId, { challenge: next });
  }
  return { ready: true as const, pinLength: d.pinLength, passkeyId: d.passkey?.id ?? null, challenge: next?.value ?? null, challengeUntil: next?.expiresAt ?? null };
}

/** The account, or null when it is gone. Asked for while the PIN or fingerprint is being checked, to save a wait. */
const account = (uid: string) =>
  adminAuth().getUser(uid).catch((e: { code?: string }) => {
    if (e?.code === "auth/user-not-found") return null;
    // Trouble reaching the account service says nothing about the account: the PIN must stay.
    console.error("Quick sign-in: could not read the account:", e?.code ?? "unknown");
    return "unknown" as const;
  });

async function tokenFor(d: Device, deviceId: string, now: number, asked: ReturnType<typeof account>): Promise<{ token: string; next: Next }> {
  const uid = d.uid;
  const user = await asked;
  if (user === "unknown") return fail("unavailable", "Sign-in is busy right now. Please try again in a moment.");
  if (!user) {
    await ref(deviceId).delete();
    fail("not-found", NOT_SET_UP);
  }
  if (user!.disabled) fail("permission-denied", "This account is disabled. Please contact support.");
  const next = d.passkey ? nextChallenge(now) : null;
  const [token] = await Promise.all([adminAuth().createCustomToken(uid), change(deviceId, { failures: 0, usedAt: now, challenge: next })]);
  return {
    token,
    next: next && { passkeyId: d.passkey!.id, challenge: next.value, challengeUntil: next.expiresAt },
  };
}

const PIN_TOO_OLD = `Your PIN is ${SECRET_MAX_AGE_DAYS} days old and must be changed. Install the Surya Travels update, or sign in with your email and password.`;

/**
 * Signs in with the PIN or the fingerprint. Gives a sign-in token, or how many PIN tries are left. When the PIN is too
 * old it gives no token but `expired`; the app then asks again with the PIN and a new one. Apps from before that rule
 * do not send `renew` and get a message instead.
 */
export async function signIn(
  ctx: CallContext,
  input: { deviceId: string; deviceKey: string; pin?: string; assertion?: Assertion; renew?: boolean; newPin?: string },
): Promise<{ ok: true; token: string; next: Next } | { ok: false; expired: true } | Exclude<PinResult, { ok: true }>> {
  const tooOld = () => (input.renew ? { ok: false as const, expired: true as const } : fail("failed-precondition", PIN_TOO_OLD));
  if (input.assertion) {
    const d = await deviceFor(input.deviceId, input.deviceKey);
    if (!d) return { ok: false, off: true };
    const asked = account(d.uid);
    const ch = d.challenge;
    const fresh = ch && ch.purpose === "get" && ch.expiresAt >= ctx.now;
    if (!d.passkey || !fresh || !assertionValid(d.passkey, ch!.value, input.assertion)) {
      await change(input.deviceId, { challenge: null });
      fail("permission-denied", "The fingerprint was not recognised. Use your PIN, or try again.");
    }
    if (pinExpired(d, ctx.now)) {
      await change(input.deviceId, { challenge: null });
      return tooOld();
    }
    return { ok: true, ...(await tokenFor(d, input.deviceId, ctx.now, asked)) };
  }
  if (!input.pin) fail("invalid-argument", "Enter your PIN.");
  if (input.newPin) checkNewPin(input.newPin);
  const got = await checkPin(input.deviceId, input.deviceKey, input.pin!);
  if ("result" in got) return got.result as Exclude<PinResult, { ok: true }>;
  if (pinExpired(got.device, ctx.now)) {
    if (!input.newPin) return tooOld();
    await replacePin(input.deviceId, got.device, input.pin!, input.newPin, ctx.now);
  }
  return { ok: true, ...(await tokenFor(got.device, input.deviceId, ctx.now, account(got.device.uid))) };
}

/** Removes PIN and fingerprint sign-in from the device, for "Use another account". */
export async function forgetDevice(input: { deviceId: string; deviceKey: string }) {
  if (await deviceFor(input.deviceId, input.deviceKey)) await ref(input.deviceId).delete();
  return { ok: true as const };
}

/**
 * Whether this server can give out sign-in tokens: it needs the Firebase service account. Asked once when it starts
 * and shown on /health, because a server without it would only fail when somebody types their PIN.
 */
export async function canSignIn(): Promise<boolean> {
  try {
    await adminAuth().createCustomToken("health-check");
    await adminAuth().getUser("health-check");
    return true;
  } catch (e) {
    const code = (e as { code?: string }).code ?? "unknown";
    if (code === "auth/user-not-found") return true;
    console.error("PIN and fingerprint sign-in is not available on this server:", code);
    return false;
  }
}
