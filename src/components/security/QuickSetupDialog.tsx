import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { clsx } from "clsx";
import { LogOut } from "lucide-react";
import type { User } from "firebase/auth";
import { Button } from "@/components/common/ui";
import { addFingerprint, pinProblem, readDevice, setPin, signInWithPin, type PinCheck } from "@/app/quickSignIn";
import { SECRET_HISTORY } from "@shared";
import { ApiError } from "@/services/api";
import { say, tr } from "@/i18n";
import { LockDialog } from "./LockDialog";
import { FingerprintArt, PinSlots, SuccessCheck, type FingerprintState } from "./lockParts";

export type SetupIntent = "setup" | "change" | "fingerprint" | "renew";
type Step = "current" | "choose" | "confirm" | "fingerprint" | "done";

const STEPS: Record<SetupIntent, Step[]> = {
  setup: ["choose", "confirm", "fingerprint"],
  change: ["current", "choose", "confirm"],
  fingerprint: ["current", "fingerprint"],
  renew: ["current", "choose", "confirm"],
};

/**
 * Setting up PIN and fingerprint sign-in, changing the PIN, or adding the fingerprint. Setting up comes straight after
 * signing in with the password and cannot be closed: everybody signs in with a PIN (and a fingerprint where the device
 * has one) from then on. Only signing out leaves it.
 *
 * "renew" is for a PIN that is too old, before anybody is signed in (`user` is null): the new PIN signs in.
 */
export function QuickSetupDialog({ user, intent, canFingerprint, currentPin = "", why, onOff, onClose, onSignOut, onDone }: {
  user: User | null; intent: SetupIntent; canFingerprint: boolean;
  /** The PIN just typed, so it is not asked for again. */
  currentPin?: string;
  /** Why this is asked now, instead of the usual text. */
  why?: string;
  /** Too many wrong PINs while renewing: PIN sign-in is off now. */
  onOff?: () => void;
  onClose?: () => void; onSignOut: () => void; onDone: (message: string) => void;
}) {
  const [needsCurrent, setNeedsCurrent] = useState(!currentPin);
  const steps = STEPS[intent].filter((s) => (s === "fingerprint" ? canFingerprint : s !== "current" || needsCurrent));
  const [step, setStep] = useState<Step>(steps[0]!);
  const [current, setCurrent] = useState(currentPin);
  const [first, setFirst] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [fp, setFp] = useState<FingerprintState>("idle");
  const [tries, setTries] = useState(0);
  const [doneText, setDoneText] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const forced = intent === "setup" || intent === "renew";
  const changing = intent === "change" || intent === "renew";
  const pinLength = readDevice()?.pinLength || 6;

  useEffect(() => { if (step === "done" || step === "fingerprint") box.current?.focus(); }, [step]);

  const go = (next: Step) => { setStep(next); setValue(""); setError(null); };
  const fail = (text: string) => { setError(text); setShake((n) => n + 1); setValue(""); };
  const wrong = (r: Exclude<PinCheck, { ok: true }>) => {
    if ("off" in r) {
      if (onOff) return onOff();
      setStale(true);
      return fail(tr("Wrong PIN 5 times. PIN sign-in is off on this device: sign out, then sign in with your email and password."));
    }
    setCurrent("");
    setNeedsCurrent(true);
    go("current");
    fail(tr("Wrong PIN. {0} tries left.", r.left));
  };
  const problem = (e: unknown) => {
    if (e instanceof ApiError && e.code === "failed-precondition") setStale(true);
    fail(e instanceof Error ? say(e.message) : tr("Something went wrong. Please try again."));
  };
  const finish = (text: string) => { setDoneText(text); go("done"); };

  const choose = (v = value) => {
    const p = pinProblem(v);
    if (p) return fail(say(p));
    setFirst(v);
    go("confirm");
  };
  const confirm = async (v = value) => {
    if (v !== first) return fail(tr("The two PINs do not match. Try again."));
    setBusy(true);
    try {
      const r = intent === "renew" ? await signInWithPin(current, v) : await setPin(user!, v, changing ? current : undefined);
      if (!r.ok) return wrong(r);
      if (intent === "renew") return onDone("");
      if (intent === "change") return finish(tr("Your new PIN is set."));
      if (steps.includes("fingerprint")) return go("fingerprint");
      finish(tr("PIN sign-in is on."));
    } catch (e) {
      // Such as a PIN used before: choose another one.
      if (e instanceof ApiError && e.code === "invalid-argument") go("choose");
      problem(e);
    } finally {
      setBusy(false);
    }
  };
  const scan = async () => {
    setFp("scanning");
    setError(null);
    try {
      const r = await addFingerprint(user!, intent === "setup" ? first : current);
      if (!r.ok) {
        setFp("idle");
        return wrong(r);
      }
      setFp("success");
      window.setTimeout(() => finish(tr("Fingerprint sign-in is on.")), 900);
    } catch (e) {
      const cancelled = e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "AbortError");
      setFp("error");
      setTries((n) => n + 1);
      setError(cancelled ? tr("The fingerprint was not added. It was cancelled or took too long.") : e instanceof Error ? say(e.message) : tr("The fingerprint was not added. Please try again."));
    }
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (step === "current") { if (value.length >= 4) { setCurrent(value); go(changing ? "choose" : "fingerprint"); } }
    else if (step === "choose") choose();
    else if (step === "confirm") void confirm();
  };

  const title =
    step === "done" ? tr("All set")
    : step === "fingerprint" ? tr("Add your fingerprint")
    : step === "current" ? (changing ? tr("Change your PIN") : tr("Add your fingerprint"))
    : step === "confirm" ? tr("Confirm your PIN")
    : changing || why ? tr("Choose a new PIN") : tr("Set up quick sign-in");
  const at = steps.indexOf(step);
  const closable = !forced && !!onClose && fp !== "scanning";

  return (
    <LockDialog title={title} titleId="quick-setup-title" open={step === "done"} onClose={closable ? onClose : undefined} boxRef={box}>
          <div>
            {why && step === steps[0] ? <p className="mx-auto mt-1 max-w-80 text-sm text-muted">{why}</p> : forced && step === "choose" && intent === "setup" && (
              <p className="mx-auto mt-1 max-w-80 text-sm text-muted">
                {tr("For your safety, Surya Travels signs you out when you close it and after an hour. Sign in again with a PIN or your fingerprint.")}
              </p>
            )}
            {at >= 0 && steps.length > 1 && (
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
                {forced && <p className="text-sm text-muted">{tr("Next time, tap Sign in and use your PIN or fingerprint.")}</p>}
                <Button className="btn-sunrise" onClick={() => onDone(doneText)}>{forced ? tr("Continue") : tr("Done")}</Button>
              </div>
            ) : step === "fingerprint" ? (
              <div className="space-y-4">
                <div className="flex justify-center py-2"><FingerprintArt state={fp} size={128} /></div>
                <p className="text-sm text-navy-800" role="status">
                  {fp === "scanning" ? tr("Touch the fingerprint sensor now…")
                    : fp === "success" ? tr("Fingerprint sign-in is on.")
                    : tr("Tap Add fingerprint, then touch the sensor when your device asks.")}
                </p>
                <Feedback error={error} />
                {fp !== "success" && (
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button className="btn-sunrise" loading={fp === "scanning"} onClick={() => void scan()}>{fp === "error" ? tr("Try again") : tr("Add fingerprint")}</Button>
                    {/* Required where the device has one; after a failed try it can be left for later. */}
                    {(!forced || tries > 0) && (
                      <Button variant="outline" disabled={fp === "scanning"} onClick={() => (forced ? finish(tr("PIN sign-in is on.")) : onClose?.())}>
                        {forced ? tr("Skip on this device") : tr("Cancel")}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <form onSubmit={onSubmit} className="space-y-4" noValidate>
                <p className="text-sm text-muted">
                  {step === "current" ? tr("Enter your current PIN.")
                    : step === "confirm" ? tr("Enter the same PIN again.")
                    : `${tr("4 to 6 digits. Avoid repeated or consecutive digits.")}${changing || why ? ` ${tr("It must be different from your last {0} PINs.", SECRET_HISTORY)}` : ""}`}
                </p>
                <PinSlots
                  label={step === "current" ? tr("Current PIN") : step === "confirm" ? tr("Enter it again") : tr("New PIN")}
                  value={value} onChange={(v) => { setValue(v); setError(null); }} shake={shake} disabled={busy || stale} autoFocus
                  slots={step === "current" ? pinLength : step === "confirm" ? first.length : 6}
                  optionalFrom={step === "choose" ? 4 : undefined}
                  onComplete={step === "confirm" ? (v) => void confirm(v) : step === "current" ? (v) => { setCurrent(v); go(changing ? "choose" : "fingerprint"); } : undefined}
                />
                <Feedback error={error} />
                <div className="flex flex-wrap justify-center gap-2">
                  {step === "confirm" && <Button variant="outline" onClick={() => go("choose")} disabled={busy}>{tr("Back")}</Button>}
                  {!stale && (
                    <Button type="submit" loading={busy} className="btn-sunrise" disabled={value.length < 4}>
                      {step === "confirm" ? (changing ? tr("Save") : tr("Set PIN")) : tr("Continue")}
                    </Button>
                  )}
                </div>
              </form>
            )}
          </div>
          {(forced || stale) && step !== "done" && (
            <button type="button" onClick={onSignOut} disabled={fp === "scanning"}
              className="mx-auto flex items-center gap-1.5 text-sm font-medium text-royal-700 underline-offset-2 hover:underline">
              <LogOut className="size-4" aria-hidden />{user ? tr("Sign out") : tr("Use email and password instead")}
            </button>
          )}
    </LockDialog>
  );
}

function Feedback({ error }: { error: string | null }): ReactNode {
  return <div className="flex min-h-5 items-center justify-center">{error && <p role="alert" className="text-sm font-medium text-red-700">{error}</p>}</div>;
}
