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
import { signingIn, signInFailed } from "@/app/appLock";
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

  const ensureProfile = useCallback(async (extra: { fullName?: string; phone?: string } = {}) => {
    try {
      await customerApi("createUserProfile", extra);
    } catch {
      // Non-fatal: the profile is retried on the next sign-in.
    }
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      user,
      role,
      blocked,
      initializing,
      async register({ fullName, email, phone, password }) {
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        await updateProfile(cred.user, { displayName: fullName });
        await sendEmailVerification(cred.user).catch(() => undefined);
        await ensureProfile({ fullName, phone });
      },
      async login(email, password) {
        // Signing in with the account opens the app without asking for the app lock.
        signingIn();
        await signInWithEmailAndPassword(auth, email, password).catch((e) => { signInFailed(); throw e; });
        await ensureProfile();
        void refreshPush();
      },
      async loginWithGoogle() {
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: "select_account" });
        signingIn();
        try {
          await signInWithPopup(auth, provider);
          await ensureProfile();
        } catch (e) {
          const code = (e as { code?: string })?.code ?? "";
          if (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment") {
            await signInWithRedirect(auth, provider);
            return;
          }
          signInFailed();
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
