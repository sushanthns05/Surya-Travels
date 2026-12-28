/** PIN and fingerprint sign-in from start to end, against the Auth and Firestore emulators. */
process.env.GCLOUD_PROJECT ||= "demo-surya-quick";
process.env.DISABLE_RATE_LIMIT = "true";
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= "127.0.0.1:9099";

import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { customerOps, publicOps } from "../api";
import type { CallContext } from "../lib/context";
import { dispatch } from "../lib/dispatcher";
import { adminAuth, db } from "../lib/firebase";

const uid = `quick-${Date.now()}`;
const sec = () => Math.floor(Date.now() / 1000);
const ctx = (o: Partial<CallContext> = {}): CallContext => ({ uid, email: `${uid}@example.com`, emailVerified: true, role: null, ip: "127.0.0.1", now: Date.now(), authTime: sec(), signInProvider: "password", ...o });
const anon = (): CallContext => ({ uid: null, email: null, emailVerified: false, role: null, ip: "127.0.0.1", now: Date.now() });
const cust = <T = any>(op: string, data: unknown, c = ctx()) => dispatch(customerOps, c, { op, data }) as Promise<T>;
const pub = <T = any>(op: string, data: unknown) => dispatch(publicOps, anon(), { op, data }) as Promise<T>;
const sha = (s: string | Buffer) => createHash("sha256").update(s).digest();

let device: { deviceId: string; deviceKey: string };

beforeAll(async () => {
  await adminAuth().createUser({ uid, email: `${uid}@example.com`, password: "Secret123" });
});
afterAll(async () => {
  await adminAuth().deleteUser(uid).catch(() => undefined);
  const left = await db().collection("quickSignIns").where("uid", "==", uid).get();
  for (const d of left.docs) await d.ref.delete();
});

describe("PIN sign-in", () => {
  it("needs a fresh sign-in with the password to set up a new device", async () => {
    await expect(cust("quickSignInSetup", { pin: "2580" }, ctx({ authTime: sec() - 3600 }))).rejects.toThrow(/sign in again/);
    await expect(cust("quickSignInSetup", { pin: "2580" }, ctx({ signInProvider: "custom" }))).rejects.toThrow(/sign in again/);
    await expect(cust("quickSignInSetup", { pin: "1234" })).rejects.toThrow(/too easy/);
    const made = await cust("quickSignInSetup", { pin: "2580" });
    expect(made).toMatchObject({ pinLength: 4 });
    device = { deviceId: made.deviceId, deviceKey: made.deviceKey };
    const saved = (await db().collection("quickSignIns").doc(device.deviceId).get()).data()!;
    expect(JSON.stringify(saved)).not.toContain("2580");
    expect(JSON.stringify(saved)).not.toContain(device.deviceKey);
  });

  it("signs in with the right PIN, only with this device's key", async () => {
    expect(await pub("quickSignInStart", device)).toMatchObject({ ready: true, pinLength: 4, passkeyId: null });
    const got = await pub("quickSignIn", { ...device, pin: "2580" });
    expect(got.ok).toBe(true);
    expect(typeof got.token).toBe("string");
    expect(await pub("quickSignIn", { ...device, deviceKey: "x".repeat(43), pin: "2580" })).toEqual({ ok: false, off: true });
  });

  it("keeps the PIN when the account service has trouble", async () => {
    const down = vi.spyOn(adminAuth(), "getUser").mockRejectedValueOnce(Object.assign(new Error("no answer"), { code: "app/network-timeout" }));
    await expect(pub("quickSignIn", { ...device, pin: "2580" })).rejects.toThrow(/try again/);
    down.mockRestore();
    expect((await pub("quickSignIn", { ...device, pin: "2580" })).ok).toBe(true);
  });

  it("changing the PIN needs the current one", async () => {
    expect(await cust("quickSignInSetup", { ...device, pin: "1357", currentPin: "9999" })).toEqual({ ok: false, left: 4 });
    expect(await cust("quickSignInSetup", { ...device, pin: "1357", currentPin: "2580" })).toMatchObject({ deviceId: device.deviceId, pinLength: 4 });
    expect((await pub("quickSignIn", { ...device, pin: "2580" })).ok).toBe(false);
    expect((await pub("quickSignIn", { ...device, pin: "1357" })).ok).toBe(true);
  });

  it("turns PIN sign-in off on the device after five wrong PINs in a row", async () => {
    for (const left of [4, 3, 2, 1]) expect(await pub("quickSignIn", { ...device, pin: "0007" })).toEqual({ ok: false, left });
    expect(await pub("quickSignIn", { ...device, pin: "0007" })).toEqual({ ok: false, off: true });
    expect(await pub("quickSignIn", { ...device, pin: "1357" })).toEqual({ ok: false, off: true });
    expect(await pub("quickSignInStart", device)).toEqual({ ready: false });
  });
});

describe("fingerprint sign-in", () => {
  const key = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const credentialId = "ZmluZ2VycHJpbnQta2V5LTE";
  const origin = "http://localhost:5173";
  const authData = Buffer.concat([sha("localhost"), Buffer.from([0x05, 0, 0, 0, 1])]);

  it("adds the fingerprint after the PIN, and signs in with it once per challenge", async () => {
    const made = await cust("quickSignInSetup", { pin: "4826" });
    device = { deviceId: made.deviceId, deviceKey: made.deviceKey };
    expect(await cust("quickSignInPasskeyStart", { ...device, pin: "1111" })).toEqual({ ok: false, left: 4 });
    const start = await cust("quickSignInPasskeyStart", { ...device, pin: "4826" });
    const created = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: start.challenge, origin }));
    await cust("quickSignInPasskeyFinish", {
      ...device, credentialId, alg: -7,
      publicKey: key.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
      clientDataJSON: created.toString("base64url"), authenticatorData: authData.toString("base64url"),
    });

    const signed = (challenge: string) => {
      const client = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin }));
      return {
        credentialId,
        clientDataJSON: client.toString("base64url"),
        authenticatorData: authData.toString("base64url"),
        signature: sign("sha256", Buffer.concat([authData, sha(client)]), key.privateKey).toString("base64url"),
      };
    };
    const answer = async () => {
      const begin = await pub("quickSignInStart", device);
      expect(begin).toMatchObject({ ready: true, passkeyId: credentialId });
      return signed(begin.challenge);
    };
    // With a PIN of over 50 days the finger is recognised, but it does not sign in.
    const saved = db().collection("quickSignIns").doc(device.deviceId);
    await saved.update({ pinSetAt: Date.now() - 51 * 86_400_000 });
    expect(await pub("quickSignIn", { ...device, assertion: await answer(), renew: true })).toEqual({ ok: false, expired: true });
    await expect(pub("quickSignIn", { ...device, assertion: await answer() })).rejects.toThrow(/50 days old/);
    await saved.update({ pinSetAt: Date.now() });

    const assertion = await answer();
    const got = await pub("quickSignIn", { ...device, assertion });
    expect(got.ok).toBe(true);
    // The same signature cannot be used twice.
    await expect(pub("quickSignIn", { ...device, assertion })).rejects.toThrow(/not recognised/);

    // Signing in gives out the challenge for the next time, good for days, which asking again does not replace.
    const byPin = await pub("quickSignIn", { ...device, pin: "4826" });
    expect(byPin.next).toMatchObject({ passkeyId: credentialId, challengeUntil: expect.any(Number) });
    expect(byPin.next.challengeUntil - Date.now()).toBeGreaterThan(29 * 86_400_000);
    expect((await pub("quickSignInStart", device)).challenge).toBe(byPin.next.challenge);
    const kept = await pub("quickSignIn", { ...device, assertion: signed(byPin.next.challenge) });
    expect(kept.ok).toBe(true);
    expect(kept.next.challenge).not.toBe(byPin.next.challenge);
    await expect(pub("quickSignIn", { ...device, assertion: signed(byPin.next.challenge) })).rejects.toThrow(/not recognised/);
    // Not after its days are over either.
    const again = (await pub("quickSignIn", { ...device, pin: "4826" })).next;
    await saved.update({ challenge: { value: again.challenge, purpose: "get", expiresAt: Date.now() - 1 } });
    await expect(pub("quickSignIn", { ...device, assertion: signed(again.challenge) })).rejects.toThrow(/not recognised/);
  });

  it("use another account removes the device", async () => {
    await pub("quickSignInForget", device);
    expect(await pub("quickSignInStart", device)).toEqual({ ready: false });
  });
});
