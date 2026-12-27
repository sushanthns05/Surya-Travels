import { webcrypto } from "node:crypto";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ user: { uid: "u1", displayName: "Asha Rao", email: "asha@example.com" } as { uid: string; displayName: string; email: string } | null, logout: vi.fn(async () => undefined) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: auth.user, initializing: false, logout: auth.logout }) }));

import {
  addFingerprint, checkSecret, derToRaw, isLocked, lockNow, readLock, resetLockState, setUpLock, signingIn, toB64url, unlockWithFingerprint, waitAfter,
  watchAway, weakSecret,
} from "@/app/appLock";
import { AppLockGate } from "@/components/security/AppLock";
import { AppLockSettings } from "@/components/security/AppLockSettings";

const subtle = webcrypto.subtle;
const ROUNDS = 1_000; // the app uses 310 000; a few are enough to test
let now = 1_800_000_000_000;

beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  vi.spyOn(Date, "now").mockImplementation(() => now);
  localStorage.clear();
  sessionStorage.clear();
  resetLockState();
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
/** A new page load: the lock forgets that it was opened. */
const reload = () => resetLockState();

describe("PIN and password rules", () => {
  it("wants 4 to 6 digits that are not easy to guess", () => {
    expect(weakSecret("pin", "123")).toBe("Use 4 to 6 digits.");
    expect(weakSecret("pin", "1234567")).toBe("Use 4 to 6 digits.");
    expect(weakSecret("pin", "12a4")).toBe("Use 4 to 6 digits.");
    for (const easy of ["0000", "1234", "987654", "111111"]) expect(weakSecret("pin", easy)).toMatch(/too easy/);
    expect(weakSecret("pin", "2580")).toBeNull();
    expect(weakSecret("pin", "1357")).toBeNull();
  });
  it("wants a password of 8 or more with a letter and a number", () => {
    expect(weakSecret("password", "short1")).not.toBeNull();
    expect(weakSecret("password", "lettersonly")).not.toBeNull();
    expect(weakSecret("password", "surya2026")).toBeNull();
  });
});

describe("the lock", () => {
  it("stores only a hash, and asks again after the app is opened again", async () => {
    await setUpLock("u1", "pin", "2580", ROUNDS);
    expect(isLocked("u1")).toBe(false); // it stays open on the device that set it
    expect(localStorage.getItem("surya-lock:u1")).not.toContain("2580");
    expect(readLock("u1")).toMatchObject({ kind: "pin", size: 4, failures: 0, bio: null, awayMin: 1 });
    reload();
    expect(isLocked("u1")).toBe(true);
    expect(isLocked("someone-else")).toBe(false);
    expect(await checkSecret("u1", "2581")).toEqual({ ok: false, left: 9, waitMs: 0, signOut: false });
    expect(isLocked("u1")).toBe(true);
    expect(await checkSecret("u1", "2580")).toEqual({ ok: true });
    expect(isLocked("u1")).toBe(false);
    expect(readLock("u1")!.failures).toBe(0);
  });

  it("waits longer after five wrong tries, and signs out after ten", async () => {
    await setUpLock("u1", "password", "surya2026", ROUNDS);
    reload();
    for (let i = 1; i <= 4; i++) expect(await checkSecret("u1", "wrong")).toMatchObject({ ok: false, left: 10 - i, waitMs: 0 });
    expect(await checkSecret("u1", "wrong")).toMatchObject({ left: 5, waitMs: 30_000 });
    // Even the right password waits.
    expect(await checkSecret("u1", "surya2026")).toMatchObject({ ok: false, waitMs: 30_000 });
    expect([5, 6, 7, 8, 9].map(waitAfter)).toEqual([30_000, 60_000, 120_000, 240_000, 480_000]);
    for (let i = 6; i <= 9; i++) {
      now += waitAfter(i - 1);
      expect(await checkSecret("u1", "wrong")).toMatchObject({ left: 10 - i, waitMs: waitAfter(i) });
    }
    now += waitAfter(9);
    expect(await checkSecret("u1", "wrong")).toEqual({ ok: false, left: 0, waitMs: 0, signOut: true });
    expect(readLock("u1")).toBeNull();
  });

  it("opens without asking right after signing in with the account", async () => {
    await setUpLock("u1", "pin", "2580", ROUNDS);
    reload();
    signingIn();
    expect(isLocked("u1")).toBe(false);
    lockNow("u1");
    expect(isLocked("u1")).toBe(true); // used once only
  });

  it("asks after a reload even when the lock was set just after signing in", async () => {
    signingIn();
    expect(isLocked("u1")).toBe(false); // the first look after signing in uses it up
    await setUpLock("u1", "pin", "2580", ROUNDS);
    reload();
    expect(isLocked("u1")).toBe(true);
  });

  it("locks again after the chosen time away", async () => {
    await setUpLock("u1", "pin", "2580", ROUNDS);
    const stop = watchAway();
    const show = (state: "hidden" | "visible") => {
      Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    show("hidden");
    now += 50_000;
    show("visible");
    expect(isLocked("u1")).toBe(false); // under a minute
    show("hidden");
    now += 61_000;
    show("visible");
    expect(isLocked("u1")).toBe(true);
    stop();
  });
});

// ───────────── Fingerprint: a passkey made by a pretend device ─────────────
const enc = new TextEncoder();
const sha = async (b: Uint8Array | ArrayBuffer) => new Uint8Array(await subtle.digest("SHA-256", new Uint8Array(b)));
/** r and s side by side → DER, as authenticators send ES256 signatures. */
function rawToDer(raw: Uint8Array): Uint8Array {
  const int = (b: Uint8Array) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    const v = b.slice(i);
    return v[0]! & 0x80 ? [0x02, v.length + 1, 0, ...v] : [0x02, v.length, ...v];
  };
  const body = [...int(raw.slice(0, 32)), ...int(raw.slice(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}
async function pretendDevice({ checksWho = true, tamper = false } = {}) {
  const keys = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const spki = await subtle.exportKey("spki", keys.publicKey);
  const id = webcrypto.getRandomValues(new Uint8Array(16));
  const authData = async () => {
    const out = new Uint8Array(37);
    out.set(await sha(enc.encode(location.hostname)));
    out[32] = checksWho ? 0x05 : 0x01;
    return out;
  };
  const clientData = (type: string, challenge: BufferSource) =>
    enc.encode(JSON.stringify({ type, challenge: toB64url(challenge as Uint8Array), origin: location.origin }));
  vi.stubGlobal("PublicKeyCredential", { isUserVerifyingPlatformAuthenticatorAvailable: async () => true });
  Object.defineProperty(navigator, "credentials", {
    configurable: true,
    value: {
      create: async ({ publicKey }: { publicKey: PublicKeyCredentialCreationOptions }) => {
        const data = await authData();
        return { rawId: id.buffer, response: { clientDataJSON: clientData("webauthn.create", publicKey.challenge).buffer, getAuthenticatorData: () => data.buffer, getPublicKey: () => spki, getPublicKeyAlgorithm: () => -7 } };
      },
      get: async ({ publicKey }: { publicKey: PublicKeyCredentialRequestOptions }) => {
        const data = await authData();
        const client = clientData("webauthn.get", publicKey.challenge);
        const signed = new Uint8Array([...data, ...(await sha(client))]);
        const raw = new Uint8Array(await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, signed));
        if (tamper) raw[10] = raw[10]! ^ 0xff;
        return { rawId: id.buffer, response: { clientDataJSON: client.buffer, authenticatorData: data.buffer, signature: rawToDer(raw).buffer } };
      },
    },
  });
}

describe("fingerprint unlock", () => {
  it("reads DER signatures, with or without a leading zero", () => {
    const raw = new Uint8Array(64).map((_, i) => (i === 0 || i === 32 ? 0x80 : i));
    expect(derToRaw(rawToDer(raw))).toEqual(raw);
    const small = new Uint8Array(64).map((_, i) => (i < 2 ? 0 : i));
    expect(derToRaw(rawToDer(small))).toEqual(small);
  });

  it("opens the app when the device's signature checks out", async () => {
    await pretendDevice();
    await setUpLock("u1", "pin", "2580", ROUNDS);
    await addFingerprint("u1", { email: "asha@example.com", name: "Asha Rao" });
    expect(readLock("u1")!.bio).toMatchObject({ alg: -7 });
    reload();
    expect(isLocked("u1")).toBe(true);
    expect(await unlockWithFingerprint("u1")).toBe(true);
    expect(isLocked("u1")).toBe(false);
  });

  it("stays locked when the signature is wrong", async () => {
    await pretendDevice({ tamper: true });
    await setUpLock("u1", "pin", "2580", ROUNDS);
    await addFingerprint("u1", { email: "a@b.c", name: "" });
    reload();
    expect(await unlockWithFingerprint("u1")).toBe(false);
    expect(isLocked("u1")).toBe(true);
  });

  it("refuses a passkey that did not check who the person is", async () => {
    await pretendDevice({ checksWho: false });
    await setUpLock("u1", "pin", "2580", ROUNDS);
    await expect(addFingerprint("u1", { email: "a@b.c", name: "" })).rejects.toThrow("The fingerprint was not added.");
  });
});

describe("the lock screen", () => {
  it("hides the app until the PIN is typed, and opens as soon as the last digit is in", async () => {
    await setUpLock("u1", "pin", "2580", ROUNDS);
    reload();
    render(<AppLockGate onSignedOut={() => undefined}><p>the booking page</p></AppLockGate>);
    expect(screen.getByRole("dialog", { name: "Surya Travels is locked" })).toBeInTheDocument();
    expect(screen.getByText("Hi, Asha. Enter your PIN to continue.")).toBeInTheDocument();
    expect(screen.getByText("the booking page").parentElement).toHaveAttribute("aria-hidden", "true");
    const input = screen.getByLabelText("PIN");
    fireEvent.change(input, { target: { value: "2581" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong PIN. 9 tries left before you are signed out on this device.");
    fireEvent.change(input, { target: { value: "2580" } });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("the booking page").parentElement).not.toHaveAttribute("aria-hidden");
  });

  it("signs out and removes the lock when the customer has forgotten the PIN", async () => {
    await setUpLock("u1", "pin", "2580", ROUNDS);
    reload();
    const signedOut = vi.fn();
    render(<AppLockGate onSignedOut={signedOut}><p>the app</p></AppLockGate>);
    fireEvent.click(screen.getByRole("button", { name: "Forgot your PIN? Sign out" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign out" })); });
    expect(auth.logout).toHaveBeenCalledOnce();
    expect(signedOut).toHaveBeenCalledOnce();
    expect(readLock("u1")).toBeNull();
  });
});

describe("setting the lock up in the popup", () => {
  it("chooses a PIN, asks for it again, then shows the tick", async () => {
    render(<AppLockSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Set a PIN" }));
    const dialog = screen.getByRole("dialog", { name: "Choose a PIN" });
    expect(dialog).toBeInTheDocument();
    const continueButton = screen.getByRole("button", { name: "Continue" });
    expect(continueButton).toBeDisabled();
    fireEvent.change(screen.getByLabelText("New PIN"), { target: { value: "1234" } });
    fireEvent.click(continueButton);
    expect(screen.getByRole("alert")).toHaveTextContent("too easy to guess");
    fireEvent.change(screen.getByLabelText("New PIN"), { target: { value: "2580" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    // Typed again wrongly: it shakes and asks again; right: the lock is on.
    fireEvent.change(screen.getByLabelText("Enter it again"), { target: { value: "2581" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("The two entries do not match. Try again.");
    expect(readLock("u1")).toBeNull();
    fireEvent.change(screen.getByLabelText("Enter it again"), { target: { value: "2580" } });
    expect(await screen.findByRole("heading", { name: "All set" })).toBeInTheDocument();
    expect(screen.getAllByText("App lock is on.").length).toBeGreaterThan(0);
    expect(readLock("u1")).toMatchObject({ kind: "pin", size: 4 });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("On")).toBeInTheDocument();
  });

  it("asks for the PIN in use before turning the lock off", async () => {
    await setUpLock("u1", "pin", "2580", ROUNDS);
    render(<AppLockSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Turn off app lock" }));
    fireEvent.change(screen.getByLabelText("Current PIN"), { target: { value: "1111" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong PIN. 9 tries left");
    expect(readLock("u1")).not.toBeNull();
    fireEvent.change(screen.getByLabelText("Current PIN"), { target: { value: "2580" } });
    await waitFor(() => expect(readLock("u1")).toBeNull());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("App lock is off.")).toBeInTheDocument();
  });
});
