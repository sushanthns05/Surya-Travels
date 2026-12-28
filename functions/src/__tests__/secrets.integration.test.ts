/** PINs and passwords: changed every 50 days, never one of the last three. Against the Auth and Firestore emulators. */
process.env.GCLOUD_PROJECT ||= "demo-surya-quick";
process.env.DISABLE_RATE_LIMIT = "true";
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= "127.0.0.1:9099";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { customerOps, publicOps } from "../api";
import type { CallContext } from "../lib/context";
import { dispatch } from "../lib/dispatcher";
import { adminAuth, db } from "../lib/firebase";

const uid = `secrets-${Date.now()}`;
const email = `${uid}@example.com`;
const DAY = 86_400_000;
let now = Date.now();
const later = (days: number) => { now += days * DAY; };
const ctx = (o: Partial<CallContext> = {}): CallContext => ({ uid, email, emailVerified: true, role: null, ip: "127.0.0.1", now, authTime: now / 1000, signInProvider: "password", ...o });
const cust = <T = any>(op: string, data: unknown, o: Partial<CallContext> = {}) => dispatch(customerOps, ctx(o), { op, data }) as Promise<T>;
const pub = <T = any>(op: string, data: unknown) => dispatch(publicOps, { ...ctx(), uid: null }, { op, data }) as Promise<T>;
/** Is this the account's password now? */
const works = async (password: string) =>
  (await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }),
  })).ok;

beforeAll(async () => { await adminAuth().createUser({ uid, email, password: "First-Pass-1" }); });
afterAll(async () => {
  await adminAuth().deleteUser(uid).catch(() => undefined);
  await adminAuth().deleteUser(`${uid}-g`).catch(() => undefined);
  await db().collection("signInSecrets").doc(uid).delete();
  const left = await db().collection("quickSignIns").where("uid", "==", uid).get();
  for (const d of left.docs) await d.ref.delete();
});

describe("the PIN", () => {
  let device: { deviceId: string; deviceKey: string };
  const change = (pin: string, currentPin: string, d = device) => cust("quickSignInSetup", { ...d, pin, currentPin });

  it("signs in until 50 days are over, then only with a new PIN", async () => {
    const made = await cust("quickSignInSetup", { pin: "2580" });
    device = { deviceId: made.deviceId, deviceKey: made.deviceKey };
    later(49.9);
    expect((await pub("quickSignIn", { ...device, pin: "2580", renew: true })).ok).toBe(true);
    later(0.2);
    expect(await pub("quickSignIn", { ...device, pin: "2580", renew: true })).toEqual({ ok: false, expired: true });
    expect((await cust("signInCheck", device)).pin.due).toBe(true);
    // An app from before this rule gets told what to do.
    await expect(pub("quickSignIn", { ...device, pin: "2580" })).rejects.toThrow(/50 days old/);
    // Neither a wrong PIN nor the same or an easy one gets through.
    expect(await pub("quickSignIn", { ...device, pin: "9999", newPin: "1357", renew: true })).toEqual({ ok: false, left: 4 });
    await expect(pub("quickSignIn", { ...device, pin: "2580", newPin: "2580", renew: true })).rejects.toThrow(/last 3/);
    await expect(pub("quickSignIn", { ...device, pin: "2580", newPin: "1111", renew: true })).rejects.toThrow(/too easy/);
    const got = await pub("quickSignIn", { ...device, pin: "2580", newPin: "1357", renew: true });
    expect(got).toMatchObject({ ok: true, token: expect.any(String) });
    expect((await pub("quickSignIn", { ...device, pin: "1357", renew: true })).ok).toBe(true);
    expect(await cust("signInCheck", device)).toMatchObject({ pin: { due: false, by: now + 50 * DAY } });
  });

  it("cannot be one of the last three; the fourth last can", async () => {
    await change("2468", "1357");
    for (const pin of ["2580", "1357", "2468"]) await expect(change(pin, "2468")).rejects.toThrow(/last 3/);
    await change("8642", "2468");
    await expect(change("1357", "8642")).rejects.toThrow(/last 3/);
    expect(await change("2580", "8642")).toMatchObject({ pinLength: 4 });
  });

  it("setting the device up again does not get around it, or start the 50 days again", async () => {
    await expect(cust("quickSignInSetup", { pin: "8642" })).rejects.toThrow(/last 3/);
    later(10);
    const again = await cust("quickSignInSetup", { pin: "2580" }); // the PIN in use, on a second device
    expect((await cust("signInCheck", again)).pin.by).toBe(now + 40 * DAY);
    later(41);
    await expect(cust("quickSignInSetup", { pin: "2580" })).rejects.toThrow(/last 3/);
  });

  it("knows the PIN of a device set up before the rule", async () => {
    const made = await cust("quickSignInSetup", { pin: "9713" });
    const old = { deviceId: made.deviceId, deviceKey: made.deviceKey };
    await db().collection("signInSecrets").doc(uid).delete();
    const ref = db().collection("quickSignIns").doc(old.deviceId);
    const { pinSetAt: _gone, ...before } = (await ref.get()).data()!;
    await ref.set({ ...before, createdAt: now });
    await expect(change("9713", "9713", old)).rejects.toThrow(/last 3/);
    await change("7319", "9713", old);
    await expect(change("9713", "7319", old)).rejects.toThrow(/last 3/);
  });

  it("is kept only as a hash", async () => {
    const saved = JSON.stringify((await db().collection("signInSecrets").doc(uid).get()).data());
    expect(saved).toContain("hash");
    expect(saved).not.toMatch(/"(7319|9713)"/);
  });
});

describe("the password", () => {
  it("counts from the first sign-in after the rule, and is due after 50 days", async () => {
    expect((await cust("signInCheck", {})).password).toEqual({ due: null, by: now + 50 * DAY });
    later(1);
    expect((await cust("signInCheck", { password: "First-Pass-1" })).password).toEqual({ due: null, by: now + 49 * DAY });
    later(49);
    expect((await cust("signInCheck", {}, { signInProvider: "custom" })).password.due).toBe("old");
  });

  it("is changed only right after signing in with the old one", async () => {
    await expect(cust("changePassword", { password: "Second-Pass-2" }, { signInProvider: "custom" })).rejects.toThrow(/current password/);
    await expect(cust("changePassword", { password: "Second-Pass-2" }, { authTime: now / 1000 - 3600 })).rejects.toThrow(/current password/);
    await expect(cust("changePassword", { password: "short1" })).rejects.toThrow();
    await expect(cust("changePassword", { password: "First-Pass-1" })).rejects.toThrow(/last 3/);
    expect(await works("First-Pass-1")).toBe(true);
    expect(await cust("changePassword", { password: "Second-Pass-2" })).toEqual({ due: null, by: now + 50 * DAY });
    expect(await works("First-Pass-1")).toBe(false);
    expect(await works("Second-Pass-2")).toBe(true);
  });

  it("cannot be one of the last three; the fourth last can", async () => {
    await cust("changePassword", { password: "Third-Pass-3" });
    for (const password of ["First-Pass-1", "Second-Pass-2", "Third-Pass-3"]) await expect(cust("changePassword", { password })).rejects.toThrow(/last 3/);
    await cust("changePassword", { password: "Fourth-Pass-4" });
    expect((await cust("changePassword", { password: "First-Pass-1" })).due).toBe(null); // now: 1, 4, 3
  });

  it("notices what the reset email let through", async () => {
    // An old one again: it signs in, but must be changed, also when the app is opened again.
    expect((await cust("signInCheck", { password: "Third-Pass-3" })).password.due).toBe("reused");
    expect((await cust("signInCheck", {}, { signInProvider: "custom" })).password.due).toBe("reused");
    await expect(cust("changePassword", { password: "Fourth-Pass-4" })).rejects.toThrow(/last 3/);
    expect((await cust("changePassword", { password: "Fifth-Pass-5" })).due).toBe(null);
    // A new one: its 50 days start now.
    later(20);
    expect((await cust("signInCheck", { password: "Sixth-Pass-6" })).password).toEqual({ due: null, by: now + 50 * DAY });
    await expect(cust("changePassword", { password: "Fifth-Pass-5" })).rejects.toThrow(/last 3/);
  });

  it("is not asked of an account that has none", async () => {
    await adminAuth().createUser({ uid: `${uid}-g`, email: `${uid}-g@example.com` });
    expect((await cust("signInCheck", {}, { uid: `${uid}-g`, signInProvider: "google.com" })).password).toEqual({ due: null, by: null });
  });
});
