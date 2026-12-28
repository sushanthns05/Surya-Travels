import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  user: { uid: "u1", displayName: "Asha Rao", email: "asha@example.com" } as { uid: string; displayName: string; email: string } | null,
  logout: vi.fn(async () => undefined),
}));
const api = vi.hoisted(() => ({ customerApi: vi.fn(), publicApi: vi.fn(), signInWithCustomToken: vi.fn(), check: vi.fn(async (_data: unknown) => ({ password: { due: null, by: null }, pin: { due: false, by: null } })) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: auth.user, initializing: false, logout: auth.logout }) }));
vi.mock("@/firebase/config", () => ({ auth: {} }));
vi.mock("@/services/push", () => ({ refreshPush: vi.fn(async () => undefined) }));
vi.mock("firebase/auth", () => ({ signInWithCustomToken: api.signInWithCustomToken }));
vi.mock("@/services/api", () => {
  class ApiError extends Error { constructor(m: string, public code: string) { super(m); } }
  return { ApiError, customerApi: (op: string, data: unknown) => (op === "signInCheck" ? api.check(data) : api.customerApi(op, data)), publicApi: api.publicApi, errorMessage: (e: Error) => e.message };
});

import { clearOldSessions, prepareSignIn, readDevice, resetQuickState, signInWithFingerprint, signInWithPin } from "@/app/quickSignIn";
import { PAYMENT_GRACE_MS, SESSION_MS, sessionStart, sessionState, startSession, WARN_MS } from "@/app/session";
import { QuickSignInGate } from "@/components/security/QuickSignInGate";
import { QuickLogin } from "@/components/security/QuickLogin";

const device = { v: 1 as const, uid: "u1", name: "Asha", email: "asha@example.com", deviceId: "d".repeat(22), deviceKey: "k".repeat(43), pinLength: 4, fingerprint: false };
const saveDevice = () => { localStorage.setItem("surya-quick", JSON.stringify(device)); resetQuickState(); };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetQuickState();
  auth.user = { uid: "u1", displayName: "Asha Rao", email: "asha@example.com" };
  auth.logout.mockClear();
  api.customerApi.mockReset();
  api.publicApi.mockReset();
  api.signInWithCustomToken.mockReset();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("the hour", () => {
  it("warns two minutes before, then signs out; a payment gets 15 more minutes", () => {
    const start = 1_000_000;
    expect(sessionState(start, start + 30 * 60_000)).toEqual({ kind: "ok" });
    expect(sessionState(start, start + SESSION_MS - WARN_MS + 1_000)).toEqual({ kind: "warn", leftMs: WARN_MS - 1_000 });
    expect(sessionState(start, start + SESSION_MS)).toEqual({ kind: "end" });
    expect(sessionState(start, start + SESSION_MS + 60_000, "/payment/BK123")).toEqual({ kind: "ok" });
    expect(sessionState(start, start + SESSION_MS + PAYMENT_GRACE_MS, "/payment/BK123")).toEqual({ kind: "end" });
  });

  it("counts from the sign-in in this tab, and from now for an account it has not seen", () => {
    startSession("u1", 5_000);
    expect(sessionStart("u1")).toBe(5_000);
    const before = Date.now();
    expect(sessionStart("u2")).toBeGreaterThanOrEqual(before);
  });

  it("signs the account out an hour after signing in", async () => {
    saveDevice();
    startSession("u1", Date.now() - SESSION_MS - 1_000);
    const signedOut = vi.fn();
    render(<QuickSignInGate onSignedOut={signedOut}><p>the app</p></QuickSignInGate>);
    await waitFor(() => expect(signedOut).toHaveBeenCalledWith("hour"));
    expect(auth.logout).toHaveBeenCalledOnce();
  });

  it("shows a warning in the last two minutes", async () => {
    saveDevice();
    startSession("u1", Date.now() - SESSION_MS + 90_000);
    render(<QuickSignInGate onSignedOut={vi.fn()}><p>the app</p></QuickSignInGate>);
    expect(await screen.findByText(/you will be signed out in 2 min/)).toBeInTheDocument();
  });
});

describe("setting up after signing in", () => {
  it("must be done before using the app: choose a PIN, enter it again, then a tick", async () => {
    api.customerApi.mockResolvedValue({ deviceId: device.deviceId, deviceKey: device.deviceKey, pinLength: 4 });
    render(<QuickSignInGate onSignedOut={vi.fn()}><button>book</button></QuickSignInGate>);
    const dialog = await screen.findByRole("dialog", { name: "Set up quick sign-in" });
    expect(dialog).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Close dialog" })).toBeNull();
    expect(screen.queryByRole("button", { name: "book" })).toBeNull(); // the app is out of reach meanwhile
    fireEvent.change(screen.getByLabelText("New PIN"), { target: { value: "1234" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("alert")).toHaveTextContent("too easy to guess");
    fireEvent.change(screen.getByLabelText("New PIN"), { target: { value: "2580" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.change(screen.getByLabelText("Enter it again"), { target: { value: "2581" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("The two PINs do not match");
    expect(api.customerApi).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Enter it again"), { target: { value: "2580" } });
    expect(await screen.findByRole("heading", { name: "All set" })).toBeInTheDocument();
    expect(api.customerApi).toHaveBeenCalledWith("quickSignInSetup", { pin: "2580" });
    expect(readDevice()).toMatchObject({ uid: "u1", pinLength: 4, deviceKey: device.deviceKey });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "book" })).toBeInTheDocument();
  });

  it("offers signing out when the sign-in is too old to set up", async () => {
    const { ApiError } = await import("@/services/api");
    api.customerApi.mockRejectedValue(new (ApiError as unknown as new (m: string, c: string) => Error)("For your safety, sign in again with your email and password to set up your PIN.", "failed-precondition"));
    const signedOut = vi.fn();
    render(<QuickSignInGate onSignedOut={signedOut}><p>the app</p></QuickSignInGate>);
    await screen.findByRole("dialog");
    fireEvent.change(screen.getByLabelText("New PIN"), { target: { value: "2580" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.change(screen.getByLabelText("Enter it again"), { target: { value: "2580" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("sign in again");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(signedOut).toHaveBeenCalledWith("setup"));
  });
});

describe("signing in with the PIN", () => {
  const login = (onUsePassword = vi.fn(), onSignedIn = vi.fn()) => {
    api.publicApi.mockImplementation(async (op: string, data: { pin?: string }) => {
      if (op === "quickSignInStart") return { ready: true, pinLength: 4, passkeyId: null, challenge: null };
      if (op === "quickSignIn") return data.pin === "2580" ? { ok: true, token: "tok" } : { ok: false, left: 3 };
      return { ok: true };
    });
    api.signInWithCustomToken.mockResolvedValue({ user: { uid: "u1" } });
    render(<QuickLogin device={device} onBusy={vi.fn()} onSignedIn={onSignedIn} onUsePassword={onUsePassword} />);
    return { onUsePassword, onSignedIn };
  };

  it("says how many tries are left, then signs in with the right PIN", async () => {
    saveDevice();
    const { onSignedIn } = login();
    expect(screen.getByRole("heading", { name: "Welcome back, Asha" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("PIN"), { target: { value: "1111" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong PIN. 3 tries left.");
    fireEvent.change(screen.getByLabelText("PIN"), { target: { value: "2580" } });
    await waitFor(() => expect(api.signInWithCustomToken).toHaveBeenCalledWith({}, "tok"));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled(), { timeout: 2000 });
    expect(JSON.parse(sessionStorage.getItem("surya-session")!)).toMatchObject({ uid: "u1" });
  });

  it("goes to the password after five wrong PINs, and forgets the device", async () => {
    saveDevice();
    const { onUsePassword } = login();
    api.publicApi.mockImplementation(async (op: string) => (op === "quickSignInStart" ? { ready: true, pinLength: 4, passkeyId: null, challenge: null } : { ok: false, off: true }));
    fireEvent.change(screen.getByLabelText("PIN"), { target: { value: "1111" } });
    await waitFor(() => expect(onUsePassword).toHaveBeenCalledWith(expect.stringContaining("Wrong PIN 5 times")));
    expect(readDevice()).toBeNull();
  });

  it("offers email and password, and another account", async () => {
    saveDevice();
    const { onUsePassword } = login();
    fireEvent.click(screen.getByRole("button", { name: "Not Asha? Use another account" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Use another account" })); });
    expect(onUsePassword).toHaveBeenCalled();
    expect(readDevice()).toBeNull();
    expect(api.publicApi).toHaveBeenCalledWith("quickSignInForget", { deviceId: device.deviceId, deviceKey: device.deviceKey });
  });
});

describe("signing in with the fingerprint", () => {
  const b64 = (n: number) => "A".repeat(n);
  const setup = (get: () => Promise<unknown>) => {
    localStorage.setItem("surya-quick", JSON.stringify({ ...device, fingerprint: true }));
    resetQuickState();
    vi.stubGlobal("PublicKeyCredential", { isUserVerifyingPlatformAuthenticatorAvailable: async () => true });
    vi.stubGlobal("isSecureContext", true);
    const ask = vi.fn(get);
    Object.defineProperty(navigator, "credentials", { value: { get: ask }, configurable: true });
    api.signInWithCustomToken.mockResolvedValue({ user: { uid: "u1" } });
    return ask;
  };
  afterEach(() => vi.unstubAllGlobals());
  const show = (onSignedIn = vi.fn()) => { render(<QuickLogin device={{ ...device, fingerprint: true }} onBusy={vi.fn()} onSignedIn={onSignedIn} onUsePassword={vi.fn()} />); return onSignedIn; };
  const start = { ready: true, pinLength: 4, passkeyId: b64(24), challenge: b64(43) };

  it("asks for the finger as soon as the button is pressed, without waiting for the server again", async () => {
    const buf = new Uint8Array([1, 2, 3]).buffer;
    const ask = setup(async () => ({ rawId: buf, response: { clientDataJSON: buf, authenticatorData: buf, signature: buf } }));
    api.publicApi.mockImplementation(async (op: string) => (op === "quickSignInStart" ? start : { ok: true, token: "tok" }));
    const onSignedIn = show();
    const button = await screen.findByRole("button", { name: "Sign in with fingerprint" });
    expect(api.publicApi.mock.calls.map((c) => c[0])).toEqual(["quickSignInStart"]);
    await act(async () => { fireEvent.click(button); });
    expect(ask).toHaveBeenCalledOnce();
    expect(api.publicApi.mock.calls.map((c) => c[0])).toEqual(["quickSignInStart", "quickSignIn"]);
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled(), { timeout: 2000 });
  });

  it("does not ask for a touch while it still waits for the server, and says when that takes long", async () => {
    const ask = setup(async () => null);
    api.publicApi.mockImplementation(() => new Promise(() => undefined));
    show();
    const button = await screen.findByRole("button", { name: "Sign in with fingerprint" });
    vi.useFakeTimers();
    fireEvent.click(button);
    expect(ask).not.toHaveBeenCalled();
    expect(screen.queryByText("Touch the fingerprint sensor now…")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Signing in…");
    act(() => { vi.advanceTimersByTime(5_100); });
    expect(screen.getByRole("status")).toHaveTextContent("The server is starting, which can take a minute.");
  });

  it("gets ready afresh after somebody signed in, because that used up the last one", async () => {
    const buf = new Uint8Array([1]).buffer;
    setup(async () => ({ rawId: buf, response: { clientDataJSON: buf, authenticatorData: buf, signature: buf } }));
    api.publicApi.mockImplementation(async (op: string) => (op === "quickSignInStart" ? start : { ok: true, token: "tok" }));
    await prepareSignIn();
    await signInWithPin("2580");
    await signInWithFingerprint();
    expect(api.publicApi.mock.calls.map((c) => c[0])).toEqual(["quickSignInStart", "quickSignIn", "quickSignInStart", "quickSignIn"]);
  });

  it("asks for the finger although the server is asleep, with what it gave out last time", async () => {
    const buf = new Uint8Array([1]).buffer;
    const ask = setup(async () => ({ rawId: buf, response: { clientDataJSON: buf, authenticatorData: buf, signature: buf } }));
    const kept = (c: string, until = Date.now() + 86_400_000) => ({ passkeyId: b64(24), challenge: c, challengeUntil: until });
    const first = "B".repeat(43);
    const second = "C".repeat(43);
    localStorage.setItem("surya-quick", JSON.stringify({ ...device, fingerprint: true, next: kept(first) }));
    resetQuickState();
    let wake!: (v: unknown) => void;
    let start!: (v: unknown) => void;
    api.publicApi.mockImplementation((op: string) => new Promise((r) => { if (op === "quickSignIn") wake = r; else start = r; }));
    const onSignedIn = show();
    const button = await screen.findByRole("button", { name: "Sign in with fingerprint" });
    await act(async () => { fireEvent.click(button); });
    expect(ask).toHaveBeenCalledOnce();
    expect(readDevice()?.next).toBeNull(); // works once
    await act(async () => { wake({ ok: true, token: "tok", next: kept(second) }); });
    expect(readDevice()?.next?.challenge).toBe(second);
    // The answer to the first question comes last: the one it holds is used up already.
    await act(async () => { start({ ready: true, pinLength: 4, ...kept(first) }); });
    expect(readDevice()?.next?.challenge).toBe(second);
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled(), { timeout: 2000 });
  });

  it("does not use one that has run out", async () => {
    const ask = setup(async () => { throw new DOMException("cancelled", "NotAllowedError"); });
    localStorage.setItem("surya-quick", JSON.stringify({ ...device, fingerprint: true, next: { passkeyId: b64(24), challenge: "B".repeat(43), challengeUntil: Date.now() - 1 } }));
    resetQuickState();
    api.publicApi.mockResolvedValue(start);
    await expect(signInWithFingerprint()).rejects.toThrow("cancelled");
    expect(api.publicApi).toHaveBeenCalledWith("quickSignInStart", expect.anything());
    expect(ask).toHaveBeenCalledOnce();
  });

  it("can be tried again after it was cancelled", async () => {
    const ask = setup(async () => { throw new DOMException("cancelled", "NotAllowedError"); });
    api.publicApi.mockResolvedValue(start);
    show();
    const button = await screen.findByRole("button", { name: "Sign in with fingerprint" });
    await act(async () => { fireEvent.click(button); });
    expect(screen.getByRole("alert")).toHaveTextContent("Fingerprint sign-in was cancelled");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign in with fingerprint" })); });
    expect(ask).toHaveBeenCalledTimes(2);
  });
});

it("clears the sessions and app lock kept by older versions", () => {
  localStorage.setItem("surya-lock:u1", "{}");
  localStorage.setItem("firebase:authUser:key:[DEFAULT]", "{}");
  localStorage.setItem("surya-lang", "hi");
  clearOldSessions();
  expect(localStorage.getItem("surya-lock:u1")).toBeNull();
  expect(localStorage.getItem("firebase:authUser:key:[DEFAULT]")).toBeNull();
  expect(localStorage.getItem("surya-lang")).toBe("hi");
});
