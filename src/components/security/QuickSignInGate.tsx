import { useEffect, useRef, useState, type ReactNode } from "react";
import { Clock, LogOut } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { fingerprintAvailable, useQuickDevice } from "@/app/quickSignIn";
import { sessionStart, sessionState } from "@/app/session";
import { tr, useLang } from "@/i18n";
import { checkSecrets, clearSecretState, pinChanged, useSecretState } from "@/app/secretCheck";
import { SECRET_MAX_AGE_DAYS } from "@shared";
import { LockDialog } from "./LockDialog";
import { PasswordForm } from "./PasswordForm";
import { QuickSetupDialog } from "./QuickSetupDialog";

export type SignedOutReason = "hour" | "setup";

/**
 * Around the whole app.
 * - Straight after signing in with the password or Google, PIN (and fingerprint) sign-in must be set up for this
 *   device before going on.
 * - A password or PIN of 50 days, or a password used before, must be changed before going on.
 * - An hour after signing in the account is signed out, with a warning two minutes before. A payment in progress
 *   gets up to 15 more minutes.
 */
export function QuickSignInGate({ children, onSignedOut }: { children: ReactNode; onSignedOut: (why: SignedOutReason) => void }) {
  useLang();
  const { user, initializing, logout } = useAuth();
  const device = useQuickDevice();
  const [canFp, setCanFp] = useState<boolean | null>(null);
  const [leftMs, setLeftMs] = useState<number | null>(null);
  const ending = useRef(false);

  useEffect(() => { void fingerprintAvailable().then(setCanFp); }, []);
  // Asked once for each sign-in; without an answer it is asked again a little later.
  const uid = user?.uid ?? null;
  const secrets = useSecretState();
  useEffect(() => {
    if (!uid) return clearSecretState();
    let timer = 0;
    let left = 3;
    const ask = () => void checkSecrets(uid).catch(() => { if (left-- > 0) timer = window.setTimeout(ask, 20_000); });
    ask();
    return () => window.clearTimeout(timer);
  }, [uid]);
  const due = secrets && secrets.uid === uid ? secrets : null;
  const pinDue = !!due?.pin.due;
  const passwordDue = due?.password.due ?? null;
  const needsSetup = !initializing && !!user && (!device || device.uid !== user.uid || pinDue);
  // Stays open through the fingerprint step and the tick, after the PIN is already saved.
  const [setupFor, setSetupFor] = useState<string | null>(null);
  useEffect(() => { if (needsSetup && user) setSetupFor(user.uid); }, [needsSetup, user]);
  useEffect(() => { if (!user) setSetupFor(null); }, [user]);

  // The hour. Checked every few seconds, so a phone that slept through it signs out as soon as it wakes.
  useEffect(() => {
    if (!user) { setLeftMs(null); return; }
    ending.current = false;
    const start = sessionStart(user.uid);
    const check = () => {
      const s = sessionState(start);
      if (s.kind === "warn") setLeftMs(s.leftMs);
      else setLeftMs(null);
      if (s.kind === "end" && !ending.current) {
        ending.current = true;
        void logout().then(() => onSignedOut("hour"));
      }
    };
    check();
    const t = window.setInterval(check, 5_000);
    const onWake = () => document.visibilityState === "visible" && check();
    document.addEventListener("visibilitychange", onWake);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", onWake); };
  }, [user, logout, onSignedOut]);

  const setupOpen = !!user && setupFor === user.uid && canFp !== null;
  const passwordOpen = !!passwordDue && !setupOpen && !needsSetup;
  const hidden = needsSetup || setupOpen || passwordOpen;
  return (
    <>
      <div inert={hidden} aria-hidden={hidden || undefined}>{children}</div>
      {setupOpen && user && (
        <QuickSetupDialog
          user={user}
          intent="setup"
          canFingerprint={!!canFp}
          onSignOut={() => void logout().then(() => onSignedOut("setup"))}
          why={pinDue ? tr("Your PIN is {0} days old. For your safety, choose a new one.", SECRET_MAX_AGE_DAYS) : undefined}
          onDone={() => { setSetupFor(null); pinChanged(); }}
        />
      )}
      {passwordOpen && user && (
        <LockDialog title={tr("Choose a new password")} titleId="new-password-title" open={false}>
          <p className="text-sm text-muted">
            {passwordDue === "reused"
              ? tr("You used this password before. For your safety, choose a different one.")
              : tr("Your password is {0} days old. For your safety, choose a new one.", SECRET_MAX_AGE_DAYS)}
          </p>
          <PasswordForm user={user} required onDone={() => undefined} />
          <button type="button" onClick={() => void logout().then(() => onSignedOut("setup"))}
            className="mx-auto flex items-center gap-1.5 text-sm font-medium text-royal-700 underline-offset-2 hover:underline">
            <LogOut className="size-4" aria-hidden />{tr("Sign out")}
          </button>
        </LockDialog>
      )}
      {leftMs !== null && (
        <div role="status" className="lock-pop fixed inset-x-0 bottom-4 z-[250] mx-auto flex w-[min(30rem,calc(100%-2rem))] items-start gap-3 rounded-2xl border border-sun-500/40 bg-white p-4 text-sm shadow-[0_18px_40px_-18px_rgba(12,26,46,0.6)]">
          <Clock className="mt-0.5 size-5 shrink-0 text-sun-600" aria-hidden />
          <p>
            {tr("For your safety you will be signed out in {0}. Sign in again with your PIN or fingerprint.", leftMs >= 60_000 ? tr("{0} min", Math.ceil(leftMs / 60_000)) : tr("{0} s", Math.ceil(leftMs / 1000)))}
          </p>
        </div>
      )}
    </>
  );
}
