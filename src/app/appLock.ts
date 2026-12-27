/**
 * App lock: a PIN or a password, and if the customer likes their fingerprint, asked for each time Surya Travels opens
 * on this device and again after it has been away for the chosen time. It is kept on this device only, for one
 * signed-in account. Signing in with the account itself opens the app without it.
 *
 * The PIN or password is never stored: only a slow PBKDF2 hash of it. The fingerprint is a passkey that never leaves
 * the device; this page keeps its public key and checks every signature itself. After five wrong tries each further
 * try waits longer, and after ten the account is signed out on this device and the lock removed.
 */
import { useSyncExternalStore } from "react";
import { mark } from "@/i18n";

export type LockKind = "pin" | "password";
export interface LockSettings {
  v: 1;
  kind: LockKind;
  /** How many digits the PIN has, so the lock screen can open as soon as the last one is typed. */
  size: number;
  salt: string;
  hash: string;
  rounds: number;
  /** The fingerprint passkey: its id, public key (SPKI) and algorithm (-7 ES256, -257 RS256). */
  bio: { id: string; key: string; alg: number } | null;
  /** Minutes away before it locks again; 0 locks each time the app is left. */
  awayMin: number;
  failures: number;
  waitUntil: number;
}

export const AWAY_CHOICES = [0, 1, 5, 15] as const;
export const MAX_TRIES = 10;
const FREE_TRIES = 5;
const ROUNDS = 310_000;
/** "Immediately" still lets a fingerprint prompt or a quick look at another app pass. */
const GRACE_MS = 3_000;
const FRESH_MS = 5 * 60_000;
const KEY = (uid: string) => `surya-lock:${uid}`;
const FRESH = "surya-signin";

// ───────────── Storage and state ─────────────
const unlocked = new Set<string>();
const listeners = new Set<() => void>();
let changes = 0;
let awaySince = 0;
let prompting = false;
let fresh = 0;
const emit = () => { changes++; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => void listeners.delete(l); };
/** Re-renders when the lock changes, here or in another tab. */
export const useLockChanges = () => useSyncExternalStore(subscribe, () => changes);

export function readLock(uid: string): LockSettings | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY(uid)) ?? "null") as LockSettings | null;
    return s?.v === 1 && (s.kind === "pin" || s.kind === "password") && s.hash ? s : null;
  } catch {
    return null;
  }
}
function write(uid: string, s: LockSettings | null) {
  if (s) localStorage.setItem(KEY(uid), JSON.stringify(s));
  else localStorage.removeItem(KEY(uid));
  emit();
}

/** Called just before the customer signs in with the account, so the app opens without asking for the lock. */
export function signingIn() {
  fresh = Date.now();
  try { sessionStorage.setItem(FRESH, String(fresh)); } catch { /* private windows */ }
}
export function signInFailed() {
  fresh = 0;
  try { sessionStorage.removeItem(FRESH); } catch { /* private windows */ }
}
function justSignedIn(): boolean {
  let at = fresh;
  try { at = Math.max(at, Number(sessionStorage.getItem(FRESH) ?? 0)); } catch { /* private windows */ }
  return at > 0 && Date.now() - at < FRESH_MS;
}

/** Whether the lock screen must show for this account now. */
export function isLocked(uid: string): boolean {
  if (unlocked.has(uid)) return false;
  // Used up at the first look after signing in, whether or not a lock is set yet.
  if (justSignedIn()) {
    signInFailed();
    unlocked.add(uid);
    return false;
  }
  return !!readLock(uid);
}
export function lockNow(uid: string) { unlocked.delete(uid); emit(); }
function open(uid: string) { unlocked.add(uid); emit(); }

/** Locks again when the app comes back after the chosen time away. Returns the clean-up. */
export function watchAway(): () => void {
  const onVisibility = () => {
    if (document.visibilityState === "hidden") {
      if (!prompting) awaySince = Date.now();
      return;
    }
    const away = awaySince ? Date.now() - awaySince : 0;
    awaySince = 0;
    let changed = false;
    for (const uid of [...unlocked]) {
      const s = readLock(uid);
      if (s && away >= Math.max(s.awayMin * 60_000, GRACE_MS)) { unlocked.delete(uid); changed = true; }
    }
    if (changed) emit();
  };
  const onStorage = (e: StorageEvent) => { if (!e.key || e.key.startsWith("surya-lock:")) emit(); };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("storage", onStorage);
  return () => {
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("storage", onStorage);
  };
}

// ───────────── PIN and password ─────────────
/** Why this PIN or password cannot be used, or null; shown with say(). */
export function weakSecret(kind: LockKind, secret: string): string | null {
  if (kind === "password") return secret.length >= 8 && /[A-Za-z]/.test(secret) && /\d/.test(secret) ? null : mark("Use at least 8 characters, with a letter and a number.");
  if (!/^\d{4,6}$/.test(secret)) return mark("Use 4 to 6 digits.");
  const d = [...secret].map(Number);
  const steps = new Set(d.slice(1).map((n, i) => n - d[i]!));
  if (steps.size === 1 && [...steps].every((s) => s === 0 || s === 1 || s === -1)) return mark("This PIN is too easy to guess. Avoid repeated or consecutive digits.");
  return null;
}

const enc = new TextEncoder();
const toB64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const toB64url = (b: ArrayBuffer | Uint8Array) => toB64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const fromB64url = (s: string) => fromB64(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));

async function hashOf(secret: string, salt: Uint8Array, rounds: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), "PBKDF2", false, ["deriveBits"]);
  return toB64(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: rounds }, key, 256));
}
async function sealed(kind: LockKind, secret: string, rounds = ROUNDS) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { kind, size: kind === "pin" ? secret.length : 0, salt: toB64(salt), hash: await hashOf(secret, salt, rounds), rounds };
}

/** Turns the lock on with a new PIN or password. The app stays open. */
export async function setUpLock(uid: string, kind: LockKind, secret: string, rounds = ROUNDS): Promise<void> {
  const weak = weakSecret(kind, secret);
  if (weak) throw new Error(weak);
  const before = readLock(uid);
  unlocked.add(uid);
  write(uid, { v: 1, ...(await sealed(kind, secret, rounds)), bio: before?.bio ?? null, awayMin: before?.awayMin ?? 1, failures: 0, waitUntil: 0 });
}

export type Check = { ok: true } | { ok: false; left: number; waitMs: number; signOut: boolean };

/** How long to wait before the next try, after this many wrong ones in a row. */
export const waitAfter = (failures: number) => (failures < FREE_TRIES ? 0 : 30_000 * 2 ** (failures - FREE_TRIES));

/**
 * Checks the PIN or password. A right one opens the app; each wrong one counts, and the tenth signs the account out
 * on this device (the caller does that, and the lock is removed here).
 */
export async function checkSecret(uid: string, secret: string): Promise<Check> {
  const s = readLock(uid);
  if (!s) return { ok: true };
  const now = Date.now();
  if (s.waitUntil > now) return { ok: false, left: MAX_TRIES - s.failures, waitMs: s.waitUntil - now, signOut: false };
  if ((await hashOf(secret, fromB64(s.salt), s.rounds)) === s.hash) {
    write(uid, { ...s, failures: 0, waitUntil: 0 });
    open(uid);
    return { ok: true };
  }
  const failures = s.failures + 1;
  if (failures >= MAX_TRIES) {
    unlocked.delete(uid);
    write(uid, null);
    return { ok: false, left: 0, waitMs: 0, signOut: true };
  }
  const waitMs = waitAfter(failures);
  write(uid, { ...s, failures, waitUntil: waitMs ? now + waitMs : 0 });
  return { ok: false, left: MAX_TRIES - failures, waitMs, signOut: false };
}

export function setAway(uid: string, awayMin: number) {
  const s = readLock(uid);
  if (s) write(uid, { ...s, awayMin });
}
/** Turns the lock off; the caller has checked the PIN or password first. */
export function removeLock(uid: string) { unlocked.delete(uid); write(uid, null); }

// ───────────── Fingerprint (a passkey on this device) ─────────────
export async function fingerprintAvailable(): Promise<boolean> {
  try {
    return typeof PublicKeyCredential !== "undefined" && window.isSecureContext && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch {
    return false;
  }
}
async function prompt<T>(run: () => Promise<T>): Promise<T> {
  prompting = true;
  try { return await run(); } finally { prompting = false; awaySince = 0; }
}
const sha256 = async (b: BufferSource) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const algorithm = (alg: number) => (alg === -7 ? { name: "ECDSA", namedCurve: "P-256" } : { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" });
const importKey = (spki: Uint8Array, alg: number) => crypto.subtle.importKey("spki", spki as BufferSource, algorithm(alg), false, ["verify"]);

/** WebAuthn signs ES256 in DER; WebCrypto checks r and s side by side, 32 bytes each. */
export function derToRaw(der: Uint8Array): Uint8Array {
  if (der[0] !== 0x30) throw new Error("Not a DER signature");
  let at = der[1]! & 0x80 ? 2 + (der[1]! & 0x7f) : 2;
  const part = () => {
    if (der[at] !== 0x02) throw new Error("Not a DER signature");
    const len = der[at + 1]!;
    let n = der.slice(at + 2, at + 2 + len);
    at += 2 + len;
    while (n.length > 32 && n[0] === 0) n = n.slice(1);
    const out = new Uint8Array(32);
    out.set(n, 32 - n.length);
    return out;
  };
  const r = part();
  const s = part();
  const raw = new Uint8Array(64);
  raw.set(r);
  raw.set(s, 32);
  return raw;
}
/** Bit 0: the person touched it; bit 2: the device checked who they are (fingerprint, face or screen lock). */
const verified = (authData: Uint8Array) => (authData[32]! & 0x01) !== 0 && (authData[32]! & 0x04) !== 0;

/** Adds the fingerprint to the lock. The browser asks for it once to make the passkey. */
export async function addFingerprint(uid: string, who: { email: string; name: string }): Promise<void> {
  const s = readLock(uid);
  if (!s) throw new Error(mark("Turn on the app lock first."));
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const made = (await prompt(() => navigator.credentials.create({
    publicKey: {
      rp: { name: "Surya Travels", id: location.hostname },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: who.email, displayName: who.name || who.email },
      challenge,
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" },
      attestation: "none",
      timeout: 60_000,
    },
  }))) as PublicKeyCredential | null;
  if (!made) throw new Error(mark("The fingerprint was not added."));
  const res = made.response as AuthenticatorAttestationResponse;
  const client = JSON.parse(new TextDecoder().decode(res.clientDataJSON)) as { type: string; challenge: string; origin: string };
  if (client.type !== "webauthn.create" || client.challenge !== toB64url(challenge) || client.origin !== location.origin) throw new Error(mark("The fingerprint was not added."));
  const data = typeof res.getAuthenticatorData === "function" ? new Uint8Array(res.getAuthenticatorData()) : null;
  if (data && !verified(data)) throw new Error(mark("The fingerprint was not added."));
  const key = res.getPublicKey?.();
  const alg = res.getPublicKeyAlgorithm?.();
  if (!key || (alg !== -7 && alg !== -257)) throw new Error(mark("This browser cannot use a fingerprint for the app lock."));
  await importKey(new Uint8Array(key), alg); // throws if the key is not one we can check
  write(uid, { ...readLock(uid)!, bio: { id: toB64url(made.rawId), key: toB64(key), alg } });
}
export function removeFingerprint(uid: string) {
  const s = readLock(uid);
  if (s) write(uid, { ...s, bio: null });
}

/** Asks for the fingerprint and checks the passkey's signature. True opens the app. */
export async function unlockWithFingerprint(uid: string): Promise<boolean> {
  const s = readLock(uid);
  if (!s?.bio || s.waitUntil > Date.now()) return false;
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const got = (await prompt(() => navigator.credentials.get({
    publicKey: {
      challenge,
      rpId: location.hostname,
      allowCredentials: [{ type: "public-key", id: fromB64url(s.bio!.id) as BufferSource, transports: ["internal"] }],
      userVerification: "required",
      timeout: 60_000,
    },
  }))) as PublicKeyCredential | null;
  if (!got || toB64url(got.rawId) !== s.bio.id) return false;
  const res = got.response as AuthenticatorAssertionResponse;
  const client = JSON.parse(new TextDecoder().decode(res.clientDataJSON)) as { type: string; challenge: string; origin: string };
  if (client.type !== "webauthn.get" || client.challenge !== toB64url(challenge) || client.origin !== location.origin) return false;
  const data = new Uint8Array(res.authenticatorData);
  if (!same(data.slice(0, 32), await sha256(enc.encode(location.hostname))) || !verified(data)) return false;
  const signed = new Uint8Array(data.length + 32);
  signed.set(data);
  signed.set(await sha256(res.clientDataJSON), data.length);
  const sig = s.bio.alg === -7 ? derToRaw(new Uint8Array(res.signature)) : new Uint8Array(res.signature);
  const key = await importKey(fromB64(s.bio.key), s.bio.alg);
  const ok = await crypto.subtle.verify(s.bio.alg === -7 ? { name: "ECDSA", hash: "SHA-256" } : { name: "RSASSA-PKCS1-v1_5" }, key, sig as BufferSource, signed as BufferSource);
  if (!ok) return false;
  write(uid, { ...readLock(uid)!, failures: 0, waitUntil: 0 });
  open(uid);
  return true;
}

/** For tests: forgets which accounts are open in this tab. */
export function resetLockState() { unlocked.clear(); awaySince = 0; prompting = false; fresh = 0; emit(); }
