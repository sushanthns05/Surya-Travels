/** Checks on fingerprint sign-in that need no database: signatures, sites and PIN rules. */
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { acceptedOrigin, assertionValid, passkeyKey } from "../auth/quickSignIn";
import { easyPin } from "../shared/pin";

const sha = (s: string | Buffer) => createHash("sha256").update(s).digest();
const ec = generateKeyPairSync("ec", { namedCurve: "P-256" });
const passkey = { id: "Y3JlZGVudGlhbC1pZC0x", key: ec.publicKey.export({ format: "der", type: "spki" }).toString("base64"), alg: -7 as const };

/** What a phone sends after the fingerprint: flags 0x05 = touched and verified. */
function assertion(o: { challenge?: string; origin?: string; type?: string; flags?: number; rpId?: string; key?: typeof ec.privateKey; id?: string } = {}) {
  const client = Buffer.from(JSON.stringify({ type: o.type ?? "webauthn.get", challenge: o.challenge ?? "Y2hhbGxlbmdl", origin: o.origin ?? "https://suryatravels.web.app" }));
  const authData = Buffer.concat([sha(o.rpId ?? "suryatravels.web.app"), Buffer.from([o.flags ?? 0x05]), Buffer.from([0, 0, 0, 1])]);
  const signature = sign("sha256", Buffer.concat([authData, sha(client)]), o.key ?? ec.privateKey);
  return { credentialId: o.id ?? passkey.id, clientDataJSON: client.toString("base64url"), authenticatorData: authData.toString("base64url"), signature: signature.toString("base64url") };
}

describe("fingerprint sign-in", () => {
  it("takes a signature made by the saved passkey for the challenge it was given", () => {
    expect(assertionValid(passkey, "Y2hhbGxlbmdl", assertion())).toBe(true);
  });

  it("refuses an old challenge, another passkey, another key, another site or no fingerprint check", () => {
    expect(assertionValid(passkey, "bmV3LWNoYWxsZW5nZQ", assertion())).toBe(false);
    expect(assertionValid(passkey, "Y2hhbGxlbmdl", assertion({ id: "b3RoZXItY3JlZGVudGlhbA" }))).toBe(false);
    expect(assertionValid(passkey, "Y2hhbGxlbmdl", assertion({ key: generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey }))).toBe(false);
    expect(assertionValid(passkey, "Y2hhbGxlbmdl", assertion({ origin: "https://evil.example" }))).toBe(false);
    expect(assertionValid(passkey, "Y2hhbGxlbmdl", assertion({ rpId: "evil.example" }))).toBe(false);
    expect(assertionValid(passkey, "Y2hhbGxlbmdl", assertion({ flags: 0x01 }))).toBe(false);
    expect(assertionValid(passkey, "Y2hhbGxlbmdl", assertion({ type: "webauthn.create" }))).toBe(false);
  });

  it("takes RSA passkeys too", () => {
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const key = { ...passkey, key: rsa.publicKey.export({ format: "der", type: "spki" }).toString("base64"), alg: -257 as const };
    expect(assertionValid(key, "Y2hhbGxlbmdl", assertion({ key: rsa.privateKey }))).toBe(true);
  });

  it("accepts only Surya's sites and developers' own machines", () => {
    expect(acceptedOrigin("https://suryatravels.web.app")).toBe("https://suryatravels.web.app");
    expect(acceptedOrigin("http://localhost:5173")).toBe("http://localhost:5173");
    expect(acceptedOrigin("https://suryatravels.web.app.evil.example")).toBeNull();
    expect(acceptedOrigin("https://suryatravels.web.app/path")).toBeNull();
    expect(acceptedOrigin(42)).toBeNull();
  });

  it("saves only P-256 and RSA keys of at least 2048 bits", () => {
    expect(passkeyKey(passkey.key, -7)).toBe(passkey.key);
    expect(passkeyKey(passkey.key, -257)).toBeNull();
    const weak = generateKeyPairSync("rsa", { modulusLength: 1024 }).publicKey.export({ format: "der", type: "spki" }).toString("base64");
    expect(passkeyKey(weak, -257)).toBeNull();
    expect(passkeyKey("bm90IGEga2V5", -7)).toBeNull();
  });

  it("refuses PINs anyone would try first", () => {
    for (const pin of ["1111", "1234", "4321", "123456", "000000"]) expect(easyPin(pin)).toBe(true);
    for (const pin of ["2580", "1357", "739104"]) expect(easyPin(pin)).toBe(false);
  });
});
