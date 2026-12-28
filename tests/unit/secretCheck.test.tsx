/** Changing PINs and passwords that are 50 days old, on the website. The rules themselves are tested on the server. */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  user: { uid: "u1", displayName: "Asha Rao", email: "asha@example.com" },
  logout: vi.fn(async () => undefined),
  resetPassword: vi.fn(async () => undefined),
  customerApi: vi.fn(),
  publicApi: vi.fn(),
  reauth: vi.fn(),
  login: vi.fn(async () => ({ user: { uid: "u1" } })),
  token: vi.fn(async () => ({ user: { uid: "u1" } })),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: h.user, initializing: false, logout: h.logout, resetPassword: h.resetPassword }) }));
vi.mock("@/firebase/config", () => ({ auth: {} }));
vi.mock("@/services/push", () => ({ refreshPush: vi.fn(async () => undefined) }));
vi.mock("firebase/auth", () => ({
  signInWithCustomToken: h.token, signInWithEmailAndPassword: h.login, reauthenticateWithCredential: h.reauth,
  EmailAuthProvider: { credential: (email: string, password: string) => ({ email, password }) },
}));
vi.mock("@/services/api", () => {
  class ApiError extends Error { constructor(m: string, public code: string) { super(m); } }
  return { ApiError, customerApi: h.customerApi, publicApi: h.publicApi, errorMessage: (e: Error) => e.message };
});

import { resetQuickState } from "@/app/quickSignIn";
import { checkSecrets, clearSecretState } from "@/app/secretCheck";
import { ApiError } from "@/services/api";
import { QuickSignInGate } from "@/components/security/QuickSignInGate";
import { QuickLogin } from "@/components/security/QuickLogin";

const device = { v: 1 as const, uid: "u1", name: "Asha", email: "asha@example.com", deviceId: "d".repeat(22), deviceKey: "k".repeat(43), pinLength: 4, fingerprint: false };
const fine = { password: { due: null as "old" | "reused" | null, by: 1 }, pin: { due: false, by: 1 } };
const passwordDue = (due: "old" | "reused") => ({ ...fine, password: { due, by: 1 } });
let answer = fine;
let change: () => Promise<unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  h.reauth.mockReset();
  h.publicApi.mockReset().mockResolvedValue({ ok: true });
  sessionStorage.clear();
  localStorage.setItem("surya-quick", JSON.stringify(device));
  resetQuickState();
  clearSecretState();
  answer = fine;
  change = async () => fine.password;
  h.customerApi.mockImplementation(async (op: string) => {
    if (op === "signInCheck") return answer;
    if (op === "changePassword") return change();
    if (op === "quickSignInSetup") return { deviceId: "n".repeat(22), deviceKey: "m".repeat(43), pinLength: 4 };
    return undefined;
  });
});
const gate = () => render(<QuickSignInGate onSignedOut={vi.fn()}><button>book</button></QuickSignInGate>);
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
const sent = (op: string) => h.customerApi.mock.calls.filter((c) => c[0] === op).map((c) => c[1]);

describe("a password that must be changed", () => {
  it("is not mentioned when it is fine", async () => {
    gate();
    await waitFor(() => expect(sent("signInCheck")).toEqual([{ deviceId: device.deviceId, deviceKey: device.deviceKey }]));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "book" })).toBeInTheDocument();
  });

  it("stops the app until the current one is given and a new one is set", async () => {
    answer = passwordDue("old");
    gate();
    expect(await screen.findByRole("dialog", { name: "Choose a new password" })).toHaveTextContent("Your password is 50 days old");
    expect(screen.queryByRole("button", { name: "book" })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    h.reauth.mockRejectedValueOnce({ code: "auth/invalid-credential" });
    type("Current password", "Wrong-Pass-0");
    await press("Continue");
    expect(screen.getByRole("alert")).toHaveTextContent("The current password is not right.");
    type("Current password", "First-Pass-1");
    await press("Continue");
    expect(sent("signInCheck").at(-1)).toMatchObject({ password: "First-Pass-1" });

    type("New password", "Second-Pass-2");
    type("Enter the new password again", "Second-Pass-3");
    await press("Save new password");
    expect(screen.getByRole("alert")).toHaveTextContent("do not match");
    type("Enter the new password again", "Second-Pass-2");
    change = async () => { throw new ApiError("You used this password recently. Choose one that is different from your last 3.", "invalid-argument"); };
    await press("Save new password");
    expect(screen.getByRole("alert")).toHaveTextContent("different from your last 3");
    expect(h.login).not.toHaveBeenCalled();
    change = async () => fine.password;
    await press("Save new password");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(h.login).toHaveBeenCalledWith({}, "asha@example.com", "Second-Pass-2");
  });

  it("is not asked for again straight after signing in with it", async () => {
    answer = passwordDue("reused");
    await checkSecrets("u1", "First-Pass-1");
    gate();
    expect(await screen.findByRole("dialog")).toHaveTextContent("You used this password before");
    expect(screen.queryByLabelText("Current password")).toBeNull();
    // The server decides: when that was too long ago it is asked for after all.
    change = async () => { throw new ApiError("Enter your current password again.", "failed-precondition"); };
    type("New password", "Second-Pass-2");
    type("Enter the new password again", "Second-Pass-2");
    await press("Save new password");
    expect(screen.getByLabelText("Current password")).toBeInTheDocument();
  });

  it("needs nothing more when the reset email already changed it", async () => {
    answer = passwordDue("old");
    gate();
    await screen.findByRole("dialog");
    await press("Forgot your current password? Email me a link");
    expect(h.resetPassword).toHaveBeenCalledWith("asha@example.com");
    answer = fine;
    type("Current password", "New-From-Email-9");
    await press("Continue");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent("changePassword")).toEqual([]);
  });
});

describe("a PIN that must be changed", () => {
  it("does not sign in until a new one is chosen; one used before is refused", async () => {
    h.publicApi.mockImplementation(async (op: string, d: { newPin?: string }) => {
      if (op === "quickSignInStart") return { ready: true, pinLength: 4, passkeyId: null, challenge: null };
      if (!d.newPin) return { ok: false, expired: true };
      if (d.newPin === "1357") throw new ApiError("You used this PIN recently. Choose one that is different from your last 3.", "invalid-argument");
      return { ok: true, token: "tok" };
    });
    const onSignedIn = vi.fn();
    render(<QuickLogin device={device} onBusy={vi.fn()} onSignedIn={onSignedIn} onUsePassword={vi.fn()} />);
    await act(async () => { fireEvent.change(document.getElementById("quick-pin")!, { target: { value: "2580" } }); });
    expect(await screen.findByRole("dialog", { name: "Choose a new PIN" })).toHaveTextContent("Your PIN is 50 days old");
    expect(h.token).not.toHaveBeenCalled();
    const choose = async (pin: string) => {
      type("New PIN", pin);
      await press("Continue");
      await act(async () => { type("Enter it again", pin); });
    };
    await choose("1357");
    expect(screen.getByRole("alert")).toHaveTextContent("different from your last 3");
    await choose("8642");
    expect(h.publicApi).toHaveBeenLastCalledWith("quickSignIn", { deviceId: device.deviceId, deviceKey: device.deviceKey, pin: "2580", newPin: "8642", renew: true });
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
  });

  it("is also asked for after signing in with the password", async () => {
    answer = { ...fine, pin: { due: true, by: 1 } };
    gate();
    expect(await screen.findByRole("dialog", { name: "Choose a new PIN" })).toHaveTextContent("Your PIN is 50 days old");
    answer = fine;
    type("New PIN", "8642");
    await press("Continue");
    await act(async () => { type("Enter it again", "8642"); });
    await press("Continue");
    expect(screen.queryByRole("dialog")).toBeNull();
    // The record of the old PIN goes.
    expect(h.publicApi).toHaveBeenCalledWith("quickSignInForget", { deviceId: device.deviceId, deviceKey: device.deviceKey });
  });
});
