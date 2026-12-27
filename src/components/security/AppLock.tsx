import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Delete, Fingerprint, LockKeyhole, LogOut } from "lucide-react";
import { Alert, Button } from "@/components/common/ui";
import { useAuth } from "@/contexts/AuthContext";
import { checkSecret, fingerprintAvailable, isLocked, readLock, unlockWithFingerprint, useLockChanges, watchAway, removeLock, type LockSettings } from "@/app/appLock";
import { tr, useLang } from "@/i18n";

export const waitText = (ms: number) => (ms >= 60_000 ? tr("{0} min", Math.ceil(ms / 60_000)) : tr("{0} s", Math.ceil(ms / 1000)));

/**
 * Around the whole app. While the signed-in account is locked the app stays where it was underneath, hidden and out of
 * reach, so a booking in progress carries on after unlocking.
 */
export function AppLockGate({ children, onSignedOut }: { children: ReactNode; onSignedOut: () => void }) {
  useLang();
  useLockChanges();
  const { user, initializing, logout } = useAuth();
  const [note, setNote] = useState(false);
  useEffect(() => watchAway(), []);
  const locked = !initializing && !!user && isLocked(user.uid);
  useEffect(() => {
    if (!locked) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; };
  }, [locked]);

  const signOut = async (tooMany: boolean) => {
    if (user) removeLock(user.uid);
    await logout();
    setNote(tooMany);
    onSignedOut();
  };
  return (
    <>
      <div inert={locked} aria-hidden={locked || undefined} style={locked ? { visibility: "hidden" } : undefined}>{children}</div>
      {locked && user && readLock(user.uid) && (
        <LockScreen uid={user.uid} name={user.displayName?.trim().split(/\s+/)[0] ?? ""} settings={readLock(user.uid)!} onSignOut={signOut} />
      )}
      {note && (
        <div className="fixed inset-x-0 bottom-4 z-[300] mx-auto w-[min(32rem,calc(100%-2rem))]">
          <Alert kind="warning">
            <div className="flex items-start justify-between gap-3">
              <span>{tr("For your safety you were signed out after too many wrong tries. Sign in again to continue.")}</span>
              <button type="button" className="shrink-0 font-semibold underline" onClick={() => setNote(false)}>{tr("OK")}</button>
            </div>
          </Alert>
        </div>
      )}
    </>
  );
}

function LockScreen({ uid, name, settings, onSignOut }: { uid: string; name: string; settings: LockSettings; onSignOut: (tooMany: boolean) => Promise<void> }) {
  const pin = settings.kind === "pin";
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [canBio, setCanBio] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const tried = useRef(false);
  const waitMs = Math.max(0, settings.waitUntil - now);

  useEffect(() => {
    if (!waitMs) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [waitMs]);
  useEffect(() => { if (!waitMs) input.current?.focus(); }, [waitMs]);

  const tryFingerprint = async () => {
    setError(null);
    try {
      if (!(await unlockWithFingerprint(uid))) setError(pin ? tr("The fingerprint was not accepted. Try again, or use your PIN.") : tr("The fingerprint was not accepted. Try again, or use your password."));
    } catch {
      setError(pin ? tr("Fingerprint unlock was cancelled. Use your PIN, or try again.") : tr("Fingerprint unlock was cancelled. Use your password, or try again."));
    }
  };
  // Asks for the fingerprint once by itself when the lock shows, as banking apps do.
  useEffect(() => {
    if (!settings.bio) return;
    void fingerprintAvailable().then((ok) => {
      setCanBio(ok);
      if (ok && !tried.current && document.hasFocus() && settings.waitUntil <= Date.now()) {
        tried.current = true;
        void unlockWithFingerprint(uid).catch(() => undefined);
      }
    });
  }, [settings.bio, settings.waitUntil, uid]);

  const submit = async (value = secret) => {
    if (!value || busy || waitMs) return;
    setBusy(true);
    setError(null);
    const r = await checkSecret(uid, value);
    setBusy(false);
    setSecret("");
    setNow(Date.now());
    if (r.ok) return;
    if (r.signOut) return void onSignOut(true);
    setError(
      r.waitMs ? tr("Too many wrong tries. Try again in {0}.", waitText(r.waitMs))
      : pin ? tr("Wrong PIN. {0} tries left before you are signed out on this device.", r.left)
      : tr("Wrong password. {0} tries left before you are signed out on this device.", r.left),
    );
    input.current?.focus();
  };
  const type = (digit: string) => {
    if (waitMs || busy) return;
    const next = (secret + digit).slice(0, 6);
    setSecret(next);
    if (settings.size && next.length === settings.size) void submit(next);
  };
  const onForm = (e: FormEvent) => { e.preventDefault(); void submit(); };

  return (
    <div className="install-sky fixed inset-0 z-[300] grid place-items-center overflow-y-auto p-4">
      <div className="sunrise-stars pointer-events-none absolute inset-0 opacity-70" aria-hidden />
      <div role="dialog" aria-modal="true" aria-labelledby="lock-title" aria-describedby="lock-ask"
        className="relative w-full max-w-sm space-y-5 rounded-3xl border border-white/15 bg-white/95 p-6 text-center shadow-[0_24px_60px_-20px_rgba(12,26,46,0.8)] sm:p-8">
        <span className="install-glow mx-auto grid size-16 place-items-center rounded-full bg-linear-to-br from-sun-400 to-dawn-500 text-navy-950" aria-hidden>
          <LockKeyhole className="size-7" />
        </span>
        <div>
          <h2 id="lock-title" className="text-xl font-bold">{tr("Surya Travels is locked")}</h2>
          <p id="lock-ask" className="mt-1 text-sm text-muted">
            {name ? tr("Hi, {0}", name) + ". " : ""}
            {pin ? tr("Enter your PIN to continue.") : tr("Enter your password to continue.")}
          </p>
        </div>
        {leaving ? (
          <div className="space-y-3 text-sm">
            <p>{tr("Signing out removes the app lock on this device. Sign in again with your account to set a new one.")}</p>
            <div className="flex justify-center gap-2">
              <Button variant="danger" icon={<LogOut className="size-4" />} onClick={() => void onSignOut(false)}>{tr("Sign out")}</Button>
              <Button variant="outline" onClick={() => setLeaving(false)}>{tr("Cancel")}</Button>
            </div>
          </div>
        ) : (
          <form onSubmit={onForm} className="space-y-4" noValidate>
            <label htmlFor="lock-secret" className="sr-only">{pin ? tr("PIN") : tr("Password")}</label>
            <input
              ref={input} id="lock-secret" type="password" autoComplete="off" value={secret} disabled={!!waitMs || busy}
              inputMode={pin ? "numeric" : undefined} maxLength={pin ? 6 : 128} placeholder={pin ? "••••" : tr("Password")}
              onChange={(e) => {
                const v = pin ? e.target.value.replace(/\D/g, "").slice(0, 6) : e.target.value;
                setSecret(v);
                if (pin && settings.size && v.length === settings.size) void submit(v);
              }}
              className={`input text-center ${pin ? "text-2xl tracking-[0.6em]" : ""}`}
            />
            {pin && (
              <div className="mx-auto grid max-w-64 grid-cols-3 gap-2" aria-hidden>
                {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => <Key key={d} onClick={() => type(d)}>{d}</Key>)}
                <Key onClick={() => setSecret((s) => s.slice(0, -1))} label={tr("Delete")}><Delete className="mx-auto size-5" /></Key>
                <Key onClick={() => type("0")}>0</Key>
                <Key onClick={() => void submit()} label={tr("Unlock")} accent>✓</Key>
              </div>
            )}
            {/* Room kept for the message, so the keys do not move while the customer types. */}
            <div className="flex min-h-10 flex-col justify-center gap-1">
              {error && <p role="alert" className="text-sm font-medium text-red-700">{error}</p>}
              {!!waitMs && <p role="status" className="text-sm text-navy-800">{tr("Try again in {0}.", waitText(waitMs))}</p>}
            </div>
            {!pin && <Button type="submit" block loading={busy} disabled={!!waitMs} className="btn-sunrise">{tr("Unlock")}</Button>}
            {pin && <button type="submit" className="sr-only">{tr("Unlock")}</button>}
            {settings.bio && canBio && (
              <Button variant="outline" block disabled={!!waitMs} icon={<Fingerprint className="size-5 text-sun-600" />} onClick={() => void tryFingerprint()}>{tr("Use fingerprint")}</Button>
            )}
            <button type="button" className="text-sm font-medium text-royal-700 underline-offset-2 hover:underline" onClick={() => setLeaving(true)}>
              {pin ? tr("Forgot your PIN? Sign out") : tr("Forgot your password? Sign out")}
            </button>
          </form>
        )}
        <p className="text-xs text-muted">{tr("Your bookings and payments are not affected.")}</p>
      </div>
    </div>
  );
}

function Key({ children, onClick, label, accent }: { children: ReactNode; onClick: () => void; label?: string; accent?: boolean }) {
  return (
    <button type="button" tabIndex={-1} aria-label={label} onClick={onClick}
      className={`h-12 rounded-xl text-lg font-semibold transition-colors active:scale-95 motion-reduce:active:scale-100 ${accent ? "bg-linear-to-br from-sun-400 to-dawn-500 text-navy-950" : "bg-canvas text-navy-900 hover:bg-sun-50"}`}>
      {children}
    </button>
  );
}
