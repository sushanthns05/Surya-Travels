import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ profile: vi.fn(() => new Promise(() => undefined)) }));
vi.mock("@/firebase/config", () => ({ auth: {} }));
vi.mock("@/services/api", () => ({ customerApi: h.profile }));
vi.mock("@/services/push", () => ({ refreshPush: async () => undefined, turnPushOff: async () => undefined }));
vi.mock("firebase/auth", () => ({
  getRedirectResult: async () => null,
  onIdTokenChanged: () => () => undefined,
  signInWithEmailAndPassword: async () => ({ user: { uid: "u1" } }),
  GoogleAuthProvider: class {},
}));
import { AuthProvider, useAuth } from "@/contexts/AuthContext";

afterEach(() => vi.useRealTimers());

it("a password sign-in finishes although the server does not answer", async () => {
  vi.useFakeTimers();
  let done = false;
  const Login = () => { const { login } = useAuth(); return <button onClick={() => void login("a@b.in", "Local-Test-1!").then(() => { done = true; })}>go</button>; };
  render(<AuthProvider><Login /></AuthProvider>);
  screen.getByText("go").click();
  await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
  expect(h.profile).toHaveBeenCalledWith("createUserProfile", {});
  expect(done).toBe(false);
  await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
  expect(done).toBe(true);
});
