import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { clsx } from "clsx";
import { Eye, EyeOff, X } from "lucide-react";
import { Button } from "@/components/common/ui";
import { addFingerprint, checkSecret, readLock, removeLock, setUpLock, weakSecret, type LockKind } from "@/app/appLock";
import { say, tr } from "@/i18n";
import { waitText } from "./AppLock";
import { FingerprintArt, LockIcon, PinSlots, StrengthMeter, SuccessCheck, type FingerprintState } from "./lockParts";

export type LockIntent = "setup" | "change" | "off" | "fingerprint";
type Step = "current" | "choose" | "confirm" | "done" | "fingerprint";

/**
 * The app lock popup. Setting up: choose a PIN or password, type it again, a tick, then an offer to add the
 * fingerprint. Changing or turning off asks for the one in use first. Wrong tries count as on the lock screen.
 */
export function LockSetupDialog({ uid, who, intent, kind: startKind, canFingerprint, onClose, onSignOut, onDone }: {
  uid: string; who: { email: string; name: string }; intent: LockIntent; kind: LockKind; canFingerprint: boolean;
  onClose: () => void; onSignOut: () => void; onDone: (message: string) => void;
}) {
  const lock = readLock(uid);
  const [step, setStep] = useState<Step>(intent === "fingerprint" ? "fingerprint" : intent === "setup" ? "choose" : "current");
  const [kind, setKind] = useState<LockKind>(startKind);
  const [first, setFirst] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const [fp, setFp] = useState<FingerprintState>("idle");
  const [doneText, setDoneText] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const pin = kind === "pin";
  const changing = intent === "change";

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; before?.focus?.(); };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && fp !== "scanning") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, fp]);
  useEffect(() => { if (step === "done" || step === "fingerprint") box.current?.focus(); }, [step]);

  const go = (next: Step) => { setStep(next); setValue(""); setError(null); setShow(false); };
  const fail = (text: string) => { setError(text); setShake((n) => n + 1); setValue(""); };

  const checkCurrent = async (v = value) => {
    if (!v || busy) return;
    setBusy(true);
    const r = await checkSecret(uid, v);
    setBusy(false);
    if (r.ok) {
      if (intent === "off") { removeLock(uid); onDone(tr("App lock is off.")); return; }
      return go("choose");
    }
    if (r.signOut) return onSignOut();
    const curPin = lock?.kind === "pin";
    fail(r.waitMs ? tr("Too many wrong tries. Try again in {0}.", waitText(r.waitMs))
      : curPin ? tr("Wrong PIN. {0} tries left before you are signed out on this device.", r.left)
      : tr("Wrong password. {0} tries left before you are signed out on this device.", r.left));
  };
  const choose = (v = value) => {
    const weak = weakSecret(kind, v);
    if (weak) return fail(say(weak));
    setFirst(v);
    go("confirm");
  };
  const confirm = async (v = value) => {
    if (v !== first) return fail(tr("The two entries do not match. Try again."));
    setBusy(true);
    try {
      await setUpLock(uid, kind, v);
      setDoneText(changing ? (pin ? tr("Your new PIN is set.") : tr("Your new password is set.")) : tr("App lock is on."));
      go("done");
    } catch (e) {
      fail(say((e as Error).message));
    } finally {
      setBusy(false);
    }
  };
  const scan = async () => {
    setFp("scanning");
    setError(null);
    try {
      await addFingerprint(uid, who);
      setFp("success");
    } catch (e) {
      const cancelled = e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "AbortError");
      setFp("error");
      setError(cancelled ? tr("The fingerprint was not added. It was cancelled or took too long.") : say((e as Error).message));
    }
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (step === "current") void checkCurrent();
    else if (step === "choose") choose();
    else if (step === "confirm") void confirm();
  };

  const currentPin = lock?.kind === "pin";
  const title =
    step === "fingerprint" ? tr("Add your fingerprint")
    : step === "done" ? tr("All set")
    : step === "current" ? (intent === "off" ? tr("Turn off app lock") : tr("Change PIN or password"))
    : step === "confirm" ? (pin ? tr("Confirm your PIN") : tr("Confirm your password"))
    : pin ? (changing ? tr("Choose a new PIN") : tr("Choose a PIN")) : (changing ? tr("Choose a new password") : tr("Choose a password"));
  const steps: Step[] = intent === "change" ? ["current", "choose", "confirm"] : intent === "setup" ? ["choose", "confirm"] : [];
  const at = steps.indexOf(step);

  return (
    <div className="lock-backdrop fixed inset-0 z-[60] flex items-end justify-center bg-navy-950/60 backdrop-blur-[2px] sm:items-center sm:p-4"
      onMouseDown={(e) => e.target === e.currentTarget && fp !== "scanning" && onClose()}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="lock-setup-title"
        className="lock-pop relative w-full overflow-hidden rounded-t-3xl bg-white shadow-[0_30px_70px_-25px_rgba(12,26,46,0.9)] outline-none sm:max-w-md sm:rounded-3xl">
        {/* A small sunrise across the top. */}
        <div className="install-sky relative h-24 overflow-hidden">
          <div className="sunrise-stars absolute inset-0 opacity-80" aria-hidden />
          <span className="sun-glow absolute -bottom-10 left-1/2 size-28 -translate-x-1/2 rounded-full bg-sun-400/50 blur-2xl" aria-hidden />
          <button type="button" onClick={onClose} disabled={fp === "scanning"} aria-label={tr("Close dialog")}
            className="absolute top-3 right-3 rounded-full p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white disabled:opacity-40">
            <X className="size-5" />
          </button>
        </div>
        <span className={clsx("install-glow relative mx-auto -mt-9 grid size-[4.5rem] place-items-center rounded-2xl shadow-lg ring-4 ring-white transition-colors duration-500",
          step === "done" ? "bg-linear-to-br from-green-400 to-green-600 text-white" : "bg-linear-to-br from-sun-400 to-dawn-500 text-navy-950")}>
          <LockIcon open={step === "done"} className="size-9" />
        </span>

        <div className="space-y-5 px-5 pt-4 pb-6 text-center sm:px-7">
          <div>
            <h2 id="lock-setup-title" className="text-xl font-bold">{title}</h2>
            {at >= 0 && (
              <div className="mt-3 flex justify-center gap-1.5" aria-label={tr("Step {0} of {1}", at + 1, steps.length)} role="img">
                {steps.map((s, i) => (
                  <span key={s} className={clsx("h-1.5 rounded-full transition-all duration-500", i < at ? "w-6 bg-green-500" : i === at ? "w-10 bg-linear-to-r from-sun-400 to-dawn-500" : "w-6 bg-line")} />
                ))}
              </div>
            )}
          </div>

          <div key={step} className="lock-step">
            {step === "done" ? (
              <div className="space-y-4">
                <SuccessCheck />
                <p className="font-medium text-navy-900" role="status">{doneText}</p>
                {canFingerprint && !readLock(uid)?.bio ? (
                  <div className="flex items-center gap-3 rounded-2xl border border-sun-500/30 bg-sun-50/70 p-3 text-left">
                    <FingerprintArt size={52} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold">{tr("Add your fingerprint too?")}</p>
                      <p className="text-xs text-muted">{tr("Open Surya Travels with a touch, and keep the PIN or password for when you need it.")}</p>
                    </div>
                  </div>
                ) : null}
                <div className="flex flex-wrap justify-center gap-2">
                  {canFingerprint && !readLock(uid)?.bio ? (
                    <>
                      <Button className="btn-sunrise" onClick={() => go("fingerprint")}>{tr("Add fingerprint")}</Button>
                      <Button variant="outline" onClick={() => onDone(doneText)}>{tr("Not now")}</Button>
                    </>
                  ) : (
                    <Button className="btn-sunrise" onClick={() => onDone(doneText)}>{tr("Done")}</Button>
                  )}
                </div>
              </div>
            ) : step === "fingerprint" ? (
              <div className="space-y-4">
                <div className="flex justify-center py-2"><FingerprintArt state={fp} size={128} /></div>
                <p className="text-sm text-navy-800" role="status">
                  {fp === "scanning" ? tr("Touch the fingerprint sensor now…")
                    : fp === "success" ? tr("Fingerprint unlock is on.")
                    : tr("Tap Add fingerprint, then touch the sensor when your device asks.")}
                </p>
                <Feedback error={error} />
                <div className="flex flex-wrap justify-center gap-2">
                  {fp === "success"
                    ? <Button className="btn-sunrise" onClick={() => onDone(tr("Fingerprint unlock is on."))}>{tr("Done")}</Button>
                    : <Button className="btn-sunrise" loading={fp === "scanning"} onClick={() => void scan()}>{fp === "error" ? tr("Try again") : tr("Add fingerprint")}</Button>}
                  {fp !== "success" && <Button variant="outline" disabled={fp === "scanning"} onClick={intent === "fingerprint" ? onClose : () => onDone(doneText)}>{tr("Not now")}</Button>}
                </div>
              </div>
            ) : (
              <form onSubmit={onSubmit} className="space-y-4" noValidate>
                {step === "choose" && (
                  <KindSwitch kind={kind} onChange={(k) => { setKind(k); setValue(""); setError(null); }} />
                )}
                <p className="text-sm text-muted">
                  {step === "current" ? (currentPin ? tr("Enter your current PIN.") : tr("Enter your current password."))
                    : step === "confirm" ? (pin ? tr("Enter the same PIN again.") : tr("Enter the same password again."))
                    : pin ? tr("4 to 6 digits. Avoid repeated or consecutive digits.") : tr("At least 8 characters, with a letter and a number.")}
                </p>
                {(step === "current" ? currentPin : pin) ? (
                  <PinSlots
                    label={step === "current" ? tr("Current PIN") : step === "confirm" ? tr("Enter it again") : tr("New PIN")}
                    value={value} onChange={(v) => { setValue(v); setError(null); }} shake={shake} disabled={busy} autoFocus
                    slots={step === "current" ? lock?.size || 6 : step === "confirm" ? first.length : 6}
                    optionalFrom={step === "choose" ? 4 : undefined}
                    onComplete={step === "current" ? (v) => void checkCurrent(v) : step === "confirm" ? (v) => void confirm(v) : undefined}
                  />
                ) : (
                  <div key={shake} className={clsx("space-y-2 text-left", shake > 0 && "lock-shake")}>
                    <div className="relative">
                      <input autoFocus type={show ? "text" : "password"} autoComplete="off" value={value} disabled={busy}
                        aria-label={step === "current" ? tr("Current password") : step === "confirm" ? tr("Enter it again") : tr("New password")}
                        onChange={(e) => { setValue(e.target.value); setError(null); }}
                        className="input h-12 pr-11 text-base" />
                      <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? tr("Hide password") : tr("Show password")}
                        className="absolute inset-y-0 right-1 my-auto grid size-9 place-items-center rounded-lg text-muted hover:bg-canvas hover:text-ink">
                        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                      </button>
                    </div>
                    {step === "choose" && <StrengthMeter value={value} />}
                  </div>
                )}
                <Feedback error={error} />
                <div className="flex flex-wrap justify-center gap-2">
                  {step === "confirm" && <Button variant="outline" onClick={() => go("choose")}>{tr("Back")}</Button>}
                  <Button type="submit" loading={busy} className={intent === "off" && step === "current" ? undefined : "btn-sunrise"} variant={intent === "off" && step === "current" ? "danger" : "primary"}
                    disabled={step === "choose" ? (pin ? value.length < 4 : !value) : !value}>
                    {step === "current" ? (intent === "off" ? tr("Turn off app lock") : tr("Continue"))
                      : step === "choose" ? tr("Continue")
                      : changing ? tr("Save") : tr("Turn on app lock")}
                  </Button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** PIN or password, with a pill that slides between them. */
function KindSwitch({ kind, onChange }: { kind: LockKind; onChange: (k: LockKind) => void }) {
  return (
    <div role="radiogroup" aria-label={tr("Lock with")} className="relative mx-auto grid w-full max-w-64 grid-cols-2 rounded-full bg-canvas p-1">
      <span aria-hidden className={clsx("absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-full bg-white shadow-sm ring-1 ring-sun-500/40 transition-transform duration-300 ease-out", kind === "password" && "translate-x-full")} />
      {(["pin", "password"] as const).map((k) => (
        <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => onChange(k)}
          className={clsx("relative z-10 rounded-full py-1.5 text-sm font-semibold transition-colors", kind === k ? "text-navy-900" : "text-muted hover:text-ink")}>
          {k === "pin" ? tr("Use a PIN") : tr("Use a password")}
        </button>
      ))}
    </div>
  );
}

function Feedback({ error }: { error: string | null }): ReactNode {
  return <div className="flex min-h-5 items-center justify-center">{error && <p role="alert" className="text-sm font-medium text-red-700">{error}</p>}</div>;
}
