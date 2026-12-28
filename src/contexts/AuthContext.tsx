import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onIdTokenChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  updateProfile,
  type User,
} from "firebase/auth";
import { auth } from "@/firebase/config";
import { customerApi } from "@/services/api";
import { refreshPush, turnPushOff } from "@/services/push";
import { startSession } from "@/app/session";
import { checkSecrets } from "@/app/secretCheck";
import type { AdminRole } from "@shared";

interface AuthState {
  user: User | null;
  role: AdminRole | null;
  blocked: boolean;
  /** true until Firebase has restored the persisted session — never redirect before this is false. */
  initializing: boolean;
  register: (input: { fullName: string; email: string; phone: string; password: string }) => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  resendVerification: () => Promise<void>;
  refreshClaims: () => Promise<void>;
}

const PROFILE_WAIT_MS = 4_000;

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<AdminRole | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [initializing, setInitializing] = useState(true);

  useEffect(() => {
    void getRedirectResult(auth)
      .then((res) => {
        if (res?.user) return ensureProfile();
        return undefined;
      })
      .catch(() => undefined);
    return onIdTokenChanged(auth, async (u) => {
      setUser(u);
      if (u) {
        const token = await u.getIdTokenResult();
        setRole((token.claims.stRole as AdminRole | undefined) ?? null);
        setBlocked(token.claims.stBlocked === true);
      } else {
        setRole(null);
        setBlocked(false);
      }
      setInitializing(false);
    });
  }, []);

  const ensureProfile = useCallback(async (extra: { fullName?: string; phone?: string } = {}, signedIn?: { uid: string; password: string }) => {
    // Non-fatal: the profile is retried on the next sign-in. A slow server must not keep somebody at "signing in", so
    // after a few seconds it finishes by itself.
    const saved = customerApi("createUserProfile", extra).catch(() => undefined);
    // The password goes along once, so the server can tell a new one from one used before (secretCheck.ts).
    const checked = signedIn ? checkSecrets(signedIn.uid, signedIn.password).catch(() => undefined) : undefined;
    await Promise.race([Promise.all([saved, checked]), new Promise((r) => setTimeout(r, PROFILE_WAIT_MS))]);
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      user,
      role,
      blocked,
      initializing,
      async register({ fullName, email, phone, password }) {
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        startSession(cred.user.uid);
        await updateProfile(cred.user, { displayName: fullName });
        await sendEmailVerification(cred.user).catch(() => undefined);
        await ensureProfile({ fullName, phone }, { uid: cred.user.uid, password });
      },
      async login(email, password) {
        const cred = await signInWithEmailAndPassword(auth, email, password);
        startSession(cred.user.uid);
        await ensureProfile({}, { uid: cred.user.uid, password });
        void refreshPush();
      },
      async loginWithGoogle() {
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: "select_account" });
        try {
          const cred = await signInWithPopup(auth, provider);
          startSession(cred.user.uid);
          await ensureProfile();
        } catch (e) {
          const code = (e as { code?: string })?.code ?? "";
          if (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment") {
            await signInWithRedirect(auth, provider);
            return;
          }
          throw e;
        }
      },
      async logout() {
        sessionStorage.clear();
        await turnPushOff(); // the next person on this device must not get these alerts
        await signOut(auth);
      },
      async resetPassword(email) {
        await sendPasswordResetEmail(auth, email);
      },
      async resendVerification() {
        if (auth.currentUser) await sendEmailVerification(auth.currentUser);
      },
      async refreshClaims() {
        if (!auth.currentUser) return;
        await auth.currentUser.reload();
        const t = await auth.currentUser.getIdTokenResult(true);
        setRole((t.claims.stRole as AdminRole | undefined) ?? null);
        setBlocked(t.claims.stBlocked === true);
        setUser(auth.currentUser);
      },
    }),
    [user, role, blocked, initializing, ensureProfile],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
