import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { clsx } from "clsx";
import { LogOut, X } from "lucide-react";
import type { User } from "firebase/auth";
import { Button } from "@/components/common/ui";
import { addFingerprint, pinProblem, readDevice, setPin, type PinCheck } from "@/app/quickSignIn";
import { ApiError } from "@/services/api";
import { say, tr } from "@/i18n";
import { FingerprintArt, LockIcon, PinSlots, SuccessCheck, type FingerprintState } from "./lockParts";

export type SetupIntent = "setup" | "change" | "fingerprint";
type Step = "current" | "choose" | "confirm" | "fingerprint" | "done";

const STEPS: Record<SetupIntent, Step[]> = {
  setup: ["choose", "confirm", "fingerprint"],
  change: ["current", "choose", "confirm"],
  fingerprint: ["current", "fingerprint"],
};

/**
 * Setting up PIN and fingerprint sign-in, changing the PIN, or adding the fingerprint. Setting up comes straight after
 * signing in with the password and cannot be closed: everybody signs in with a PIN (and a fingerprint where the device
 * has one) from then on. Only signing out leaves it.
 */
export function QuickSetupDialog({ user, intent, canFingerprint, onClose, onSignOut, onDone }: {
  user: User; intent: SetupIntent; canFingerprint: boolean;
  onClose?: () => void; onSignOut: () => void; onDone: (message: string) => void;
}) {
  const steps = STEPS[intent].filter((s) => s !== "fingerprint" || canFingerprint);
  const [step, setStep] = useState<Step>(steps[0]!);
  const [current, setCurrent] = useState("");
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
  const forced = intent === "setup";
  const pinLength = readDevice()?.pinLength || 6;

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; before?.focus?.(); };
  }, []);
  useEffect(() => {
    if (forced || !onClose) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && fp !== "scanning") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [forced, onClose, fp]);
  useEffect(() => { if (step === "done" || step === "fingerprint") box.current?.focus(); }, [step]);

  const go = (next: Step) => { setStep(next); setValue(""); setError(null); };
  const fail = (text: string) => { setError(text); setShake((n) => n + 1); setValue(""); };
  const wrong = (r: Exclude<PinCheck, { ok: true }>) => {
    if ("off" in r) {
      setStale(true);
      return fail(tr("Wrong PIN 5 times. PIN sign-in is off on this device: sign out, then sign in with your email and password."));
    }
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
      const r = await setPin(user, v, intent === "change" ? current : undefined);
      if (!r.ok) return wrong(r);
      if (intent === "change") return finish(tr("Your new PIN is set."));
      if (steps.includes("fingerprint")) return go("fingerprint");
      finish(tr("PIN sign-in is on."));
    } catch (e) {
      problem(e);
    } finally {
      setBusy(false);
    }
  };
  const scan = async () => {
    setFp("scanning");
    setError(null);
    try {
      const r = await addFingerprint(user, intent === "setup" ? first : current);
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
    if (step === "current") { if (value.length >= 4) { setCurrent(value); go(intent === "change" ? "choose" : "fingerprint"); } }
    else if (step === "choose") choose();
    else if (step === "confirm") void confirm();
  };

  const title =
    step === "done" ? tr("All set")
    : step === "fingerprint" ? tr("Add your fingerprint")
    : step === "current" ? (intent === "change" ? tr("Change your PIN") : tr("Add your fingerprint"))
    : step === "confirm" ? tr("Confirm your PIN")
    : intent === "change" ? tr("Choose a new PIN") : tr("Set up quick sign-in");
  const at = steps.indexOf(step);
  const closable = !forced && !!onClose && fp !== "scanning";

  return (
    <div className="lock-backdrop fixed inset-0 z-[300] flex items-end justify-center bg-navy-950/70 backdrop-blur-[3px] sm:items-center sm:p-4"
      onMouseDown={(e) => closable && e.target === e.currentTarget && onClose!()}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="quick-setup-title"
        className="lock-pop relative max-h-full w-full overflow-y-auto rounded-t-3xl bg-white shadow-[0_30px_70px_-25px_rgba(12,26,46,0.9)] outline-none sm:max-w-md sm:rounded-3xl">
        <div className="install-sky relative h-24 overflow-hidden">
          <div className="sunrise-stars absolute inset-0 opacity-80" aria-hidden />
          <span className="sun-glow absolute -bottom-10 left-1/2 size-28 -translate-x-1/2 rounded-full bg-sun-400/50 blur-2xl" aria-hidden />
          {closable && (
            <button type="button" onClick={onClose} aria-label={tr("Close dialog")}
              className="absolute top-3 right-3 rounded-full p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white">
              <X className="size-5" />
            </button>
          )}
        </div>
        <span className={clsx("install-glow relative mx-auto -mt-9 grid size-[4.5rem] place-items-center rounded-2xl shadow-lg ring-4 ring-white transition-colors duration-500",
          step === "done" ? "bg-linear-to-br from-green-400 to-green-600 text-white" : "bg-linear-to-br from-sun-400 to-dawn-500 text-navy-950")}>
          <LockIcon open={step === "done"} className="size-9" />
        </span>

        <div className="space-y-5 px-5 pt-4 pb-6 text-center sm:px-7">
          <div>
            <h2 id="quick-setup-title" className="text-xl font-bold">{title}</h2>
            {forced && step === "choose" && (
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
                    : tr("4 to 6 digits. Avoid repeated or consecutive digits.")}
                </p>
                <PinSlots
                  label={step === "current" ? tr("Current PIN") : step === "confirm" ? tr("Enter it again") : tr("New PIN")}
                  value={value} onChange={(v) => { setValue(v); setError(null); }} shake={shake} disabled={busy || stale} autoFocus
                  slots={step === "current" ? pinLength : step === "confirm" ? first.length : 6}
                  optionalFrom={step === "choose" ? 4 : undefined}
                  onComplete={step === "confirm" ? (v) => void confirm(v) : step === "current" ? (v) => { setCurrent(v); go(intent === "change" ? "choose" : "fingerprint"); } : undefined}
                />
                <Feedback error={error} />
                <div className="flex flex-wrap justify-center gap-2">
                  {step === "confirm" && <Button variant="outline" onClick={() => go("choose")} disabled={busy}>{tr("Back")}</Button>}
                  {!stale && (
                    <Button type="submit" loading={busy} className="btn-sunrise" disabled={value.length < 4}>
                      {step === "confirm" ? (intent === "change" ? tr("Save") : tr("Set PIN")) : tr("Continue")}
                    </Button>
                  )}
                </div>
              </form>
            )}
          </div>
          {(forced || stale) && step !== "done" && (
            <button type="button" onClick={onSignOut} disabled={fp === "scanning"}
              className="mx-auto flex items-center gap-1.5 text-sm font-medium text-royal-700 underline-offset-2 hover:underline">
              <LogOut className="size-4" aria-hidden />{tr("Sign out")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Feedback({ error }: { error: string | null }): ReactNode {
  return <div className="flex min-h-5 items-center justify-center">{error && <p role="alert" className="text-sm font-medium text-red-700">{error}</p>}</div>;
}
