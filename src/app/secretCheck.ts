/**
 * After signing in, the server says whether the password or this device's PIN has to be changed: both last 50 days,
 * and the last three cannot be used again. QuickSignInGate then asks for a new one before going on.
 */
import { useSyncExternalStore } from "react";
import { EmailAuthProvider, reauthenticateWithCredential, signInWithEmailAndPassword, type User } from "firebase/auth";
import { auth } from "@/firebase/config";
import { customerApi } from "@/services/api";
import { readDevice } from "./quickSignIn";

interface PasswordState { due: "old" | "reused" | null; by: number | null }
export interface SecretState { uid: string; password: PasswordState; pin: { due: boolean; by: number | null } }

/** The server wants a sign-in with the password in the last 10 minutes to change it. */
const PROVED_MS = 8 * 60_000;
let state: SecretState | null = null;
let proved: { uid: string; at: number } | null = null;
let asked = 0;
let applied = 0;
const listeners = new Set<() => void>();
const set = (s: SecretState | null) => { state = s; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useSecretState = () => useSyncExternalStore(subscribe, () => state, () => null);

/** Asks the server. `password` is given only straight after signing in with it. */
export async function checkSecrets(uid: string, password?: string): Promise<SecretState> {
  const turn = ++asked;
  const d = readDevice();
  const r = await customerApi<Omit<SecretState, "uid">>("signInCheck", {
    ...(d?.uid === uid ? { deviceId: d.deviceId, deviceKey: d.deviceKey } : {}),
    ...(password ? { password } : {}),
  });
  if (password) proved = { uid, at: Date.now() };
  const next = { uid, ...r };
  // An answer to an earlier question must not undo a later one.
  if (turn > applied) {
    applied = turn;
    set(next);
  }
  return next;
}

/** Whether the current password has to be typed again before changing it. */
export const needsCurrentPassword = (uid: string) => proved?.uid !== uid || Date.now() - proved.at > PROVED_MS;

/** Checks the current password. Afterwards it may turn out to be a new one already, set with the reset email. */
export async function proveCurrentPassword(user: User, password: string): Promise<SecretState> {
  await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email!, password));
  return checkSecrets(user.uid, password);
}

export async function changePassword(user: User, password: string): Promise<void> {
  try {
    const next = await customerApi<PasswordState>("changePassword", { password });
    applied = ++asked;
    if (state?.uid === user.uid) set({ ...state, password: next });
  } catch (e) {
    if ((e as { code?: string }).code === "failed-precondition") proved = null;
    throw e;
  }
  // Changing it signs every device out, this one too.
  await signInWithEmailAndPassword(auth, user.email!, password);
}

/** A new PIN was set on this device. */
export function pinChanged() {
  if (!state) return;
  applied = ++asked;
  set({ ...state, pin: { due: false, by: null } });
  void checkSecrets(state.uid).catch(() => undefined);
}

export function clearSecretState() { applied = ++asked; proved = null; if (state) set(null); }
