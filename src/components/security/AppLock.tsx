import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { clsx } from "clsx";
import { Delete, Eye, EyeOff, Fingerprint, LogOut } from "lucide-react";
import { Alert, Button } from "@/components/common/ui";
import { useAuth } from "@/contexts/AuthContext";
import { checkSecret, fingerprintAvailable, isLocked, readLock, removeLock, unlockWithFingerprint, useLockChanges, watchAway, type LockSettings } from "@/app/appLock";
import { tr, useLang } from "@/i18n";
import { FingerprintArt, LockIcon, PinSlots, type FingerprintState } from "./lockParts";

export const waitText = (ms: number) => (ms >= 60_000 ? tr("{0} min", Math.ceil(ms / 60_000)) : tr("{0} s", Math.ceil(ms / 1000)));
const LEAVE_MS = 850;

/**
 * Around the whole app. While the signed-in account is locked the app stays where it was underneath, hidden and out of
 * reach, so a booking in progress carries on after unlocking. On unlocking the padlock opens and the screen fades away.
 */
export function AppLockGate({ children, onSignedOut }: { children: ReactNode; onSignedOut: () => void }) {
  useLang();
  useLockChanges();
  const { user, initializing, logout } = useAuth();
  const [note, setNote] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const was = useRef(false);
  useEffect(() => watchAway(), []);
  const locked = !initializing && !!user && isLocked(user.uid);
  useEffect(() => {
    if (!locked) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; };
  }, [locked]);
  useEffect(() => {
    const opened = was.current && !locked && !!user && !!readLock(user.uid);
    was.current = locked;
    if (!opened) return;
    setLeaving(true);
    const t = window.setTimeout(() => setLeaving(false), LEAVE_MS);
    return () => window.clearTimeout(t);
  }, [locked, user]);

  const signOut = async (tooMany: boolean) => {
    if (user) removeLock(user.uid);
    setLeaving(false);
    await logout();
    setNote(tooMany);
    onSignedOut();
  };
  const settings = user ? readLock(user.uid) : null;
  return (
    <>
      <div inert={locked} aria-hidden={locked || undefined} style={locked ? { visibility: "hidden" } : undefined}>{children}</div>
      {(locked || leaving) && user && settings && (
        <LockScreen uid={user.uid} name={user.displayName?.trim().split(/\s+/)[0] ?? ""} settings={settings} opened={!locked} onSignOut={signOut} />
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

function LockScreen({ uid, name, settings, opened, onSignOut }: { uid: string; name: string; settings: LockSettings; opened: boolean; onSignOut: (tooMany: boolean) => Promise<void> }) {
  const pin = settings.kind === "pin";
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [canBio, setCanBio] = useState(false);
  const [fp, setFp] = useState<FingerprintState>("idle");
  const [leaving, setLeaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const tried = useRef(false);
  const waitMs = Math.max(0, settings.waitUntil - now);
  const bio = !!settings.bio && canBio;

  useEffect(() => {
    if (!waitMs) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [waitMs]);
  useEffect(() => { if (!waitMs && !pin) input.current?.focus(); }, [waitMs, pin]);

  const scan = async (quiet = false) => {
    if (opened) return;
    setError(null);
    setFp("scanning");
    try {
      if (await unlockWithFingerprint(uid)) return setFp("success");
      setFp("error");
      if (!quiet) setError(pin ? tr("The fingerprint was not accepted. Try again, or use your PIN.") : tr("The fingerprint was not accepted. Try again, or use your password."));
    } catch {
      setFp(quiet ? "idle" : "error");
      if (!quiet) setError(pin ? tr("Fingerprint unlock was cancelled. Use your PIN, or try again.") : tr("Fingerprint unlock was cancelled. Use your password, or try again."));
    }
  };
  // Asks for the fingerprint once by itself when the lock shows, as banking apps do.
  useEffect(() => {
    if (!settings.bio) return;
    void fingerprintAvailable().then((ok) => {
      setCanBio(ok);
      if (ok && !tried.current && document.hasFocus() && settings.waitUntil <= Date.now()) {
        tried.current = true;
        void scan(true);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.bio, uid]);

  const submit = async (value = secret) => {
    if (!value || busy || waitMs || opened) return;
    setBusy(true);
    setError(null);
    const r = await checkSecret(uid, value);
    setBusy(false);
    setSecret("");
    setNow(Date.now());
    if (r.ok) return;
    if (r.signOut) return void onSignOut(true);
    setShake((n) => n + 1);
    setError(
      r.waitMs ? tr("Too many wrong tries. Try again in {0}.", waitText(r.waitMs))
      : pin ? tr("Wrong PIN. {0} tries left before you are signed out on this device.", r.left)
      : tr("Wrong password. {0} tries left before you are signed out on this device.", r.left),
    );
    if (!pin) input.current?.focus();
  };
  const type = (digit: string) => {
    if (waitMs || busy || opened) return;
    const next = (secret + digit).slice(0, settings.size || 6);
    setSecret(next);
    setError(null);
    if (settings.size && next.length === settings.size) void submit(next);
  };
  const onForm = (e: FormEvent) => { e.preventDefault(); void submit(); };

  return (
    <div className={clsx("install-sky fixed inset-0 z-[300] grid place-items-center overflow-y-auto p-4", opened ? "lock-leaving" : "lock-backdrop")} aria-hidden={opened || undefined}>
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden>
        <div className="sunrise-stars absolute inset-0 opacity-70" />
        <span className="sun-glow absolute -bottom-24 left-1/2 size-72 -translate-x-1/2 rounded-full bg-sun-400/40 blur-3xl" />
      </div>
      <div role={opened ? undefined : "dialog"} aria-modal={opened ? undefined : true} aria-labelledby="lock-title" aria-describedby="lock-ask"
        className="lock-pop relative w-full max-w-sm space-y-4 rounded-3xl border border-white/15 bg-white/95 p-6 text-center shadow-[0_24px_60px_-20px_rgba(12,26,46,0.8)] sm:p-8">
        {/* While the finger is read, the fingerprint takes the padlock's place. */}
        {bio && fp !== "idle" ? (
          <span className="lock-step mx-auto flex justify-center"><FingerprintArt state={opened ? "success" : fp} size={76} /></span>
        ) : (
          <span className={clsx("install-glow mx-auto grid size-16 place-items-center rounded-2xl transition-colors duration-300",
            opened ? "bg-linear-to-br from-green-400 to-green-600 text-white" : "bg-linear-to-br from-sun-400 to-dawn-500 text-navy-950")} aria-hidden>
            <LockIcon open={opened} className="size-8" />
          </span>
        )}
        <div>
          <h2 id="lock-title" className="text-xl font-bold">{opened ? tr("Welcome back") : tr("Surya Travels is locked")}</h2>
          <p id="lock-ask" className="mt-1 text-sm text-muted">
            {name ? tr("Hi, {0}", name) + ". " : ""}
            {pin ? tr("Enter your PIN to continue.") : tr("Enter your password to continue.")}
          </p>
        </div>
        {leaving ? (
          <div className="lock-step space-y-3 text-sm">
            <p>{tr("Signing out removes the app lock on this device. Sign in again with your account to set a new one.")}</p>
            <div className="flex justify-center gap-2">
              <Button variant="danger" icon={<LogOut className="size-4" />} onClick={() => void onSignOut(false)}>{tr("Sign out")}</Button>
              <Button variant="outline" onClick={() => setLeaving(false)}>{tr("Cancel")}</Button>
            </div>
          </div>
        ) : (
          <form onSubmit={onForm} className="space-y-4" noValidate>
            {pin ? (
              <PinSlots id="lock-secret" label={tr("PIN")} value={secret} slots={settings.size || 6} shake={shake} disabled={!!waitMs || busy || opened} autoFocus
                onChange={(v) => { setSecret(v); setError(null); }} onComplete={(v) => void submit(v)} />
            ) : (
              <div key={shake} className={clsx("relative", shake > 0 && "lock-shake")}>
                <label htmlFor="lock-secret" className="sr-only">{tr("Password")}</label>
                <input ref={input} id="lock-secret" type={show ? "text" : "password"} autoComplete="off" value={secret} disabled={!!waitMs || busy || opened}
                  placeholder={tr("Password")} onChange={(e) => setSecret(e.target.value)} className="input h-12 pr-11 text-center text-base" />
                <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? tr("Hide password") : tr("Show password")}
                  className="absolute inset-y-0 right-1 my-auto grid size-9 place-items-center rounded-lg text-muted hover:bg-canvas hover:text-ink">
                  {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            )}
            {pin && (
              <div className="mx-auto grid max-w-64 grid-cols-3 gap-2" aria-hidden>
                {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => <Key key={d} onClick={() => type(d)}>{d}</Key>)}
                {bio
                  ? <Key onClick={() => void scan()} label={tr("Use fingerprint")} accent><Fingerprint className={clsx("mx-auto size-6", fp === "scanning" && "animate-pulse")} /></Key>
                  : <Key onClick={() => setSecret((s) => s.slice(0, -1))} label={tr("Delete")}><Delete className="mx-auto size-5" /></Key>}
                <Key onClick={() => type("0")}>0</Key>
                {bio
                  ? <Key onClick={() => setSecret((s) => s.slice(0, -1))} label={tr("Delete")}><Delete className="mx-auto size-5" /></Key>
                  : <Key onClick={() => void submit()} label={tr("Unlock")} accent>✓</Key>}
              </div>
            )}
            {/* Room kept for the message, so the keys do not move while the customer types. */}
            <div className="flex min-h-10 flex-col justify-center gap-1 text-center">
              {error && <p role="alert" className="lock-step text-sm font-medium text-red-700">{error}</p>}
              {!!waitMs && <p role="status" className="text-sm text-navy-800">{tr("Try again in {0}.", waitText(waitMs))}</p>}
            </div>
            {!pin && <Button type="submit" block loading={busy} disabled={!!waitMs || opened} className="btn-sunrise">{tr("Unlock")}</Button>}
            {pin && <button type="submit" className="sr-only">{tr("Unlock")}</button>}
            {bio && (pin ? (
              <button type="button" disabled={!!waitMs || fp === "scanning" || opened} onClick={() => void scan()}
                className="mx-auto flex items-center gap-1.5 text-sm font-semibold text-navy-900 disabled:text-muted">
                <Fingerprint className="size-4 text-sun-600" aria-hidden />
                {fp === "scanning" ? tr("Touch the fingerprint sensor now…") : tr("Use fingerprint")}
              </button>
            ) : (
              <button type="button" disabled={!!waitMs || fp === "scanning" || opened} onClick={() => void scan()}
                className="mx-auto flex flex-col items-center gap-1.5 rounded-2xl px-4 py-1 transition-transform hover:scale-[1.03] focus-visible:scale-[1.03] disabled:hover:scale-100 motion-reduce:hover:scale-100">
                {fp === "idle" && <FingerprintArt size={64} />}
                <span className="text-sm font-semibold text-navy-900">
                  {fp === "scanning" ? tr("Touch the fingerprint sensor now…") : tr("Use fingerprint")}
                </span>
              </button>
            ))}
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
      className={`h-12 rounded-xl text-lg font-semibold transition-[transform,background-color] duration-150 active:scale-90 motion-reduce:active:scale-100 ${accent ? "bg-linear-to-br from-sun-400 to-dawn-500 text-navy-950 shadow-[0_6px_14px_-8px_rgba(249,115,22,0.9)]" : "bg-canvas text-navy-900 hover:bg-sun-50"}`}>
      {children}
    </button>
  );
}
