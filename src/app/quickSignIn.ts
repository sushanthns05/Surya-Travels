/**
 * PIN and fingerprint sign-in on this device.
 *
 * Closing Surya Travels signs the account out, and so does an hour (see session.ts). The PIN, or the fingerprint (a
 * passkey), brings it back: the server checks either and gives a sign-in token. This device keeps only its id and a
 * random device key, never the PIN; without that key the PIN is no use anywhere else.
 */
import { useSyncExternalStore } from "react";
import { signInWithCustomToken, type User } from "firebase/auth";
import { auth } from "@/firebase/config";
import { customerApi, publicApi } from "@/services/api";
import { refreshPush } from "@/services/push";
import { mark } from "@/i18n";
import { easyPin, PIN_PATTERN } from "@shared";
import { startSession } from "./session";

const KEY = "surya-quick";

export interface QuickDevice {
  v: 1;
  uid: string;
  name: string;
  email: string;
  deviceId: string;
  deviceKey: string;
  pinLength: number;
  fingerprint: boolean;
  /** What the server gave out for the next fingerprint sign-in, so the sensor can be asked for without waiting. Works once. */
  next?: Next | null;
}
interface Next { passkeyId: string; challenge: string; challengeUntil: number }

let cached: QuickDevice | null | undefined;
const listeners = new Set<() => void>();
function load(): QuickDevice | null {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? "null") as QuickDevice | null;
    return d?.v === 1 && d.deviceId && d.deviceKey ? d : null;
  } catch {
    return null;
  }
}
export function readDevice(): QuickDevice | null {
  if (cached === undefined) cached = load();
  return cached;
}
function write(d: QuickDevice | null) {
  cached = d;
  try {
    if (d) localStorage.setItem(KEY, JSON.stringify(d));
    else localStorage.removeItem(KEY);
  } catch {
    // Private windows may refuse storage; sign-in then needs the password each time.
  }
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) { cached = load(); l(); } };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(l); window.removeEventListener("storage", onStorage); };
};
export const useQuickDevice = () => useSyncExternalStore(subscribe, readDevice, () => null);

const keyOf = (d: QuickDevice) => ({ deviceId: d.deviceId, deviceKey: d.deviceKey });
const firstName = (u: User) => u.displayName?.trim().split(/\s+/)[0] ?? "";

/** Why this PIN cannot be used, or null; shown with say(). */
export function pinProblem(pin: string): string | null {
  if (!PIN_PATTERN.test(pin)) return mark("Use 4 to 6 digits.");
  if (easyPin(pin)) return mark("This PIN is too easy to guess. Avoid repeated or consecutive digits.");
  return null;
}

export type PinCheck = { ok: true } | { ok: false; left: number } | { ok: false; off: true };
/** The PIN (or fingerprint) was right, but the PIN is too old: signing in needs a new one. */
export type Expired = { ok: false; expired: true };
type Good = { ok: true; token: string; next?: Next | null };
type Wrong = { ok: false; left?: number; off?: true; expired?: true };
const asCheck = (r: Wrong): PinCheck => (r.off ? { ok: false, off: true } : { ok: false, left: r.left ?? 0 });

/**
 * Sets the PIN. A new device needs a sign-in with the password or Google just before; changing it needs the
 * current PIN.
 */
export async function setPin(user: User, pin: string, currentPin?: string): Promise<PinCheck> {
  const d = readDevice();
  const mine = d && d.uid === user.uid ? d : null;
  const r = await customerApi<{ deviceId: string; deviceKey?: string; pinLength: number } | Wrong>("quickSignInSetup", {
    pin,
    ...(mine && currentPin ? { ...keyOf(mine), currentPin } : {}),
  });
  if ("ok" in r) {
    if (r.off) write(null);
    return asCheck(r);
  }
  if (r.deviceKey && d) void publicApi("quickSignInForget", keyOf(d)).catch(() => undefined);
  write({
    v: 1, uid: user.uid, name: firstName(user), email: user.email ?? "", deviceId: r.deviceId,
    deviceKey: r.deviceKey ?? mine!.deviceKey, pinLength: r.pinLength, fingerprint: r.deviceKey ? false : !!mine?.fingerprint, next: r.deviceKey ? null : mine?.next,
  });
  return { ok: true };
}

// ───────────── Fingerprint (a passkey on this device) ─────────────
export async function fingerprintAvailable(): Promise<boolean> {
  try {
    return typeof PublicKeyCredential !== "undefined" && window.isSecureContext && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch {
    return false;
  }
}
const toB64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));
export const toB64url = (b: ArrayBuffer | Uint8Array) => toB64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));

/** Adds the fingerprint, after the PIN. The device asks for the finger once to make the passkey. */
export async function addFingerprint(user: User, pin: string): Promise<PinCheck> {
  prepared = null;
  const d = readDevice();
  if (!d || d.uid !== user.uid) throw new Error(mark("Set your PIN first."));
  const start = await customerApi<{ ok: true; challenge: string; userId: string } | Wrong>("quickSignInPasskeyStart", { ...keyOf(d), pin });
  if (!start.ok) {
    if ((start as Wrong).off) write(null);
    return asCheck(start as Wrong);
  }
  const made = (await navigator.credentials.create({
    publicKey: {
      rp: { name: "Surya Travels", id: location.hostname },
      user: { id: fromB64url(start.userId) as BufferSource, name: user.email ?? d.email, displayName: user.displayName || user.email || "Surya Travels" },
      challenge: fromB64url(start.challenge) as BufferSource,
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" },
      attestation: "none",
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;
  if (!made) throw new Error(mark("The fingerprint was not added. Please try again."));
  const res = made.response as AuthenticatorAttestationResponse;
  const key = res.getPublicKey?.();
  const alg = res.getPublicKeyAlgorithm?.();
  if (!key || (alg !== -7 && alg !== -257)) throw new Error(mark("This device cannot use a fingerprint for Surya Travels."));
  await customerApi("quickSignInPasskeyFinish", {
    ...keyOf(d),
    credentialId: toB64url(made.rawId),
    publicKey: toB64(key),
    alg,
    clientDataJSON: toB64url(res.clientDataJSON),
    ...(typeof res.getAuthenticatorData === "function" ? { authenticatorData: toB64url(res.getAuthenticatorData()) } : {}),
  });
  write({ ...readDevice()!, fingerprint: true, next: null });
  void prepareSignIn().catch(() => undefined); // so the next sign-in can ask for the finger at once
  return { ok: true };
}

export async function removeFingerprint(): Promise<void> {
  const d = readDevice();
  if (!d) return;
  await customerApi("quickSignInPasskeyRemove", keyOf(d));
  prepared = null;
  write({ ...d, fingerprint: false, next: null });
}

// ───────────── Signing in ─────────────
async function finish(token: string, next?: Next | null) {
  prepared = null; // signing in uses up what the server had ready
  const d = readDevice();
  if (d) write({ ...d, next: next ?? null });
  const cred = await signInWithCustomToken(auth, token);
  startSession(cred.user.uid);
  void refreshPush();
}

interface Start { ready: boolean; passkeyId: string | null; challenge: string | null }
/** The server's last answer, kept so the fingerprint can be asked for the moment the button is pressed. */
let prepared: { deviceId: string; at: number; start: Promise<Start> } | null = null;
/** Counts fingerprints sent, to tell an answer that is out of date. */
let uses = 0;
/** Asked again after this; the server keeps giving the same one until it is used. */
const PREPARED_MS = 150_000;

/** Gets ready to sign in: asks the server unless a recent answer (or one on its way) is there. */
export function prepareSignIn(): Promise<Start> {
  const deviceId = readDevice()?.deviceId ?? "";
  if (prepared?.deviceId === deviceId && Date.now() - prepared.at < PREPARED_MS) return prepared.start;
  const mine = { deviceId, at: Date.now(), start: checkDevice() };
  prepared = mine;
  mine.start.catch(() => { if (prepared === mine) prepared = null; });
  return mine.start;
}

/** Asks the server whether this device is still set up; forgets it here when not. */
async function checkDevice(): Promise<Start> {
  const d = readDevice();
  if (!d) return { ready: false, passkeyId: null, challenge: null };
  const before = uses;
  const r = await publicApi<{ ready: false } | { ready: true; pinLength: number; passkeyId: string | null; challenge: string | null; challengeUntil?: number | null }>("quickSignInStart", keyOf(d));
  if (!r.ready) {
    write(null);
    return { ready: false, passkeyId: null, challenge: null };
  }
  // Somebody may have signed in, or used the last one, while the answer was on its way.
  const now = readDevice();
  if (now?.deviceId === d.deviceId && before === uses) {
    const next = r.passkeyId && r.challenge && r.challengeUntil ? { passkeyId: r.passkeyId, challenge: r.challenge, challengeUntil: r.challengeUntil } : null;
    if (r.pinLength !== now.pinLength || !!r.passkeyId !== now.fingerprint || next?.challenge !== now.next?.challenge) write({ ...now, pinLength: r.pinLength, fingerprint: !!r.passkeyId, next });
  }
  return { ready: true, passkeyId: r.passkeyId, challenge: r.challenge };
}

/** `newPin` replaces a PIN that is too old. */
export async function signInWithPin(pin: string, newPin: string): Promise<PinCheck>;
export async function signInWithPin(pin: string): Promise<PinCheck | Expired>;
export async function signInWithPin(pin: string, newPin?: string): Promise<PinCheck | Expired> {
  const d = readDevice();
  if (!d) return { ok: false, off: true };
  const r = await publicApi<Good | Wrong>("quickSignIn", { ...keyOf(d), pin, renew: true, ...(newPin ? { newPin } : {}) });
  if (!r.ok) {
    if ((r as Wrong).expired) return { ok: false, expired: true };
    if ((r as Wrong).off) write(null);
    return asCheck(r as Wrong);
  }
  if (newPin) write({ ...d, pinLength: newPin.length });
  await finish((r as Good).token, (r as Good).next);
  return { ok: true };
}

/**
 * Asks for the fingerprint and signs in with it. Throws when it is cancelled or not recognised. `onStep` says when the
 * device is asking for the finger, and when the server is checking it.
 */
export async function signInWithFingerprint(onStep: (step: "asking" | "checking") => void = () => undefined): Promise<{ ok: true } | Expired> {
  const d = readDevice();
  // Kept from the last time, the sensor is asked for at once; the server may still be starting.
  const kept = d?.next && d.next.challengeUntil > Date.now() + 60_000 ? d.next : null;
  const start: Start = kept ? { ready: true, ...kept } : await prepareSignIn();
  if (!d || !start.ready || !start.passkeyId || !start.challenge) throw new Error(mark("Fingerprint sign-in is not set up on this device."));
  onStep("asking");
  const got = (await navigator.credentials.get({
    publicKey: {
      challenge: fromB64url(start.challenge) as BufferSource,
      rpId: location.hostname,
      allowCredentials: [{ type: "public-key", id: fromB64url(start.passkeyId) as BufferSource, transports: ["internal"] }],
      userVerification: "required",
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;
  if (!got) throw new DOMException("cancelled", "NotAllowedError");
  onStep("checking");
  prepared = null; // the server takes each one once
  uses++;
  const left = readDevice();
  if (left) write({ ...left, next: null });
  const res = got.response as AuthenticatorAssertionResponse;
  const r = await publicApi<Good | Expired>("quickSignIn", {
    ...keyOf(d),
    renew: true,
    assertion: {
      credentialId: toB64url(got.rawId),
      clientDataJSON: toB64url(res.clientDataJSON),
      authenticatorData: toB64url(res.authenticatorData),
      signature: toB64url(res.signature),
    },
  });
  if (!r.ok) return r;
  await finish(r.token, r.next);
  return { ok: true };
}

/** "Use another account": removes PIN and fingerprint sign-in from this device. */
export async function forgetDevice(): Promise<void> {
  const d = readDevice();
  write(null);
  if (d) await publicApi("quickSignInForget", keyOf(d)).catch(() => undefined);
}

/**
 * Sessions used to be kept after closing the app, and an app lock sat on top. Both are gone: the old saved session
 * and lock settings are cleared, so nothing stays on the device.
 */
export function clearOldSessions() {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith("surya-lock:") || k.startsWith("firebase:authUser:")) localStorage.removeItem(k);
    indexedDB?.deleteDatabase("firebaseLocalStorageDb");
  } catch {
    // Storage may be blocked; there is then nothing saved to clear.
  }
}

/** For tests. */
export function resetQuickState() { cached = undefined; prepared = null; listeners.forEach((l) => l()); }
