import { useEffect, useState, type FormEvent } from "react";
import { clsx } from "clsx";
import { Delete, Fingerprint, KeyRound, UserRoundX } from "lucide-react";
import { Button } from "@/components/common/ui";
import { fingerprintAvailable, forgetDevice, prepareSignIn, signInWithFingerprint, signInWithPin, type QuickDevice } from "@/app/quickSignIn";
import { ApiError } from "@/services/api";
import { say, tr } from "@/i18n";
import { SECRET_MAX_AGE_DAYS } from "@shared";
import { QuickSetupDialog } from "./QuickSetupDialog";
import { FingerprintArt, LockIcon, PadKey, PinSlots, type FingerprintState } from "./lockParts";

/**
 * Sign in with the PIN or the fingerprint set up on this device. Nothing is asked for by itself: the person picks.
 * The email and password, and another account, stay one tap away.
 */
export function QuickLogin({ device, onBusy, onSignedIn, onUsePassword }: {
  device: QuickDevice; onBusy: (busy: boolean) => void; onSignedIn: () => void; onUsePassword: (note?: string) => void;
}) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [canFp, setCanFp] = useState(false);
  const [fp, setFp] = useState<FingerprintState>("idle");
  const [step, setStep] = useState<"preparing" | "asking" | "checking">("preparing");
  const [opened, setOpened] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  /** The PIN is too old; with the one typed, or "" after a fingerprint. */
  const [renew, setRenew] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void fingerprintAvailable().then((ok) => live && setCanFp(ok));
    // Checks the device is still set up, so a PIN turned off elsewhere does not waste a try. It also gets the
    // fingerprint ready, so the sensor is asked for as soon as the button is pressed.
    void prepareSignIn()
      .then((r) => { if (live && !r.ready) onUsePassword(tr("PIN sign-in was turned off on this device. Sign in with your email and password, then set a new PIN.")); })
      .catch(() => undefined);
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const fingerprint = canFp && device.fingerprint;

  const wrongFive = () => tr("Wrong PIN 5 times. For your safety PIN sign-in is turned off on this device. Sign in with your email and password.");
  const done = () => {
    setOpened(true);
    window.setTimeout(onSignedIn, 650);
  };
  const failed = (e: unknown) => {
    onBusy(false);
    setError(e instanceof ApiError || e instanceof Error ? say(e.message) : tr("Something went wrong. Please try again."));
  };

  const submit = async (value = pin) => {
    if (value.length < 4 || busy || opened) return;
    setBusy(true);
    setError(null);
    onBusy(true);
    try {
      const r = await signInWithPin(value);
      if (r.ok) return done();
      if ("expired" in r) return setRenew(value);
      onBusy(false);
      setPin("");
      setShake((n) => n + 1);
      if ("off" in r) return onUsePassword(wrongFive());
      setError(tr("Wrong PIN. {0} tries left.", r.left));
    } catch (e) {
      setPin("");
      failed(e);
    } finally {
      setBusy(false);
    }
  };
  const scan = async () => {
    if (busy || opened) return;
    setError(null);
    setFp("scanning");
    setStep("preparing");
    onBusy(true);
    try {
      const r = await signInWithFingerprint(setStep);
      if (!r.ok) {
        setFp("idle");
        return setRenew("");
      }
      setFp("success");
      done();
    } catch (e) {
      setFp("error");
      onBusy(false);
      void prepareSignIn().catch(() => undefined); // ready for the next try
      const cancelled = e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "AbortError");
      if (cancelled) setError(tr("Fingerprint sign-in was cancelled. Use your PIN, or try again."));
      else failed(e);
    }
  };
  // Waiting for the server, not for the finger.
  const waiting = busy || (fp === "scanning" && step !== "asking");
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!waiting) return;
    const t = window.setTimeout(() => setSlow(true), 5_000);
    return () => window.clearTimeout(t);
  }, [waiting]);
  const type = (d: string) => {
    if (busy || opened) return;
    const next = (pin + d).slice(0, device.pinLength);
    setPin(next);
    setError(null);
    if (next.length === device.pinLength) void submit(next);
  };
  const onForm = (e: FormEvent) => { e.preventDefault(); void submit(); };

  return (
    <>
    {renew !== null && (
      <QuickSetupDialog user={null} intent="renew" canFingerprint={false} currentPin={renew}
        why={tr("Your PIN is {0} days old. For your safety, choose a new one to sign in.", SECRET_MAX_AGE_DAYS)}
        onOff={() => { onBusy(false); onUsePassword(wrongFive()); }}
        onSignOut={() => { onBusy(false); onUsePassword(); }} onDone={onSignedIn} />
    )}
    <div className="lock-pop relative overflow-hidden rounded-3xl bg-white shadow-[0_24px_60px_-24px_rgba(12,26,46,0.55)] ring-1 ring-line">
      <div className="install-sky relative h-20 overflow-hidden" aria-hidden>
        <div className="sunrise-stars absolute inset-0 opacity-80" />
        <span className="sun-glow absolute -bottom-10 left-1/2 size-28 -translate-x-1/2 rounded-full bg-sun-400/50 blur-2xl" />
      </div>
      {fp !== "idle" ? (
        <span className="lock-step relative mx-auto -mt-12 flex w-fit justify-center rounded-full bg-white p-1 shadow-lg"><FingerprintArt state={opened ? "success" : fp} size={84} /></span>
      ) : (
        <span className={clsx("install-glow relative mx-auto -mt-9 grid size-[4.5rem] place-items-center rounded-2xl shadow-lg ring-4 ring-white transition-colors duration-500",
          opened ? "bg-linear-to-br from-green-400 to-green-600 text-white" : "bg-linear-to-br from-sun-400 to-dawn-500 text-navy-950")} aria-hidden>
          <LockIcon open={opened} className="size-9" />
        </span>
      )}

      <div className="space-y-4 px-5 pt-4 pb-6 text-center sm:px-7">
        <div>
          <h2 className="text-xl font-bold">{opened ? tr("Welcome back") : device.name ? tr("Welcome back, {0}", device.name) : tr("Welcome back")}</h2>
          <p className="mt-1 truncate text-sm text-muted">{device.email}</p>
        </div>

        {forgetting ? (
          <div className="lock-step space-y-3 text-sm">
            <p>{tr("This removes PIN and fingerprint sign-in for {0} from this device. You can set it up again after signing in.", device.email)}</p>
            <div className="flex justify-center gap-2">
              <Button variant="danger" onClick={() => { void forgetDevice(); onUsePassword(); }}>{tr("Use another account")}</Button>
              <Button variant="outline" onClick={() => setForgetting(false)}>{tr("Cancel")}</Button>
            </div>
          </div>
        ) : (
          <form onSubmit={onForm} className="space-y-4" noValidate>
            <p className="text-sm text-navy-800">{fingerprint ? tr("Enter your PIN or use your fingerprint.") : tr("Enter your PIN.")}</p>
            <PinSlots id="quick-pin" label={tr("PIN")} value={pin} slots={device.pinLength} shake={shake} disabled={busy || opened} autoFocus
              onChange={(v) => { setPin(v); setError(null); }} onComplete={(v) => void submit(v)} />
            <div className="mx-auto grid max-w-64 grid-cols-3 gap-2" aria-hidden>
              {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => <PadKey key={d} onClick={() => type(d)} disabled={busy || opened}>{d}</PadKey>)}
              {fingerprint
                ? <PadKey onClick={() => void scan()} label={tr("Use fingerprint")} accent><Fingerprint className={clsx("mx-auto size-6", fp === "scanning" && "animate-pulse")} /></PadKey>
                : <span />}
              <PadKey onClick={() => type("0")} disabled={busy || opened}>0</PadKey>
              <PadKey onClick={() => setPin((s) => s.slice(0, -1))} label={tr("Delete")}><Delete className="mx-auto size-5" /></PadKey>
            </div>
            <button type="submit" className="sr-only">{tr("Sign in")}</button>
            <div className="flex min-h-10 items-center justify-center">
              {error && <p role="alert" className="lock-step text-sm font-medium text-red-700">{error}</p>}
              {waiting && !error && !opened && <p role="status" className="text-sm text-muted">{slow ? tr("The server is starting, which can take a minute. You will be signed in as soon as it is ready. To go in now, use your email and password.") : tr("Signing in…")}</p>}
            </div>
            {fingerprint && (
              <Button type="button" variant="outline" block disabled={busy || opened || fp === "scanning"} onClick={() => void scan()}
                icon={<Fingerprint className="size-4 text-sun-600" />}>
                {fp === "scanning" && step === "asking" ? tr("Touch the fingerprint sensor now…") : tr("Sign in with fingerprint")}
              </Button>
            )}
          </form>
        )}

        {!forgetting && (
          <div className="flex flex-col items-center gap-2 border-t border-line pt-4 text-sm">
            <button type="button" className="flex items-center gap-1.5 font-medium text-royal-700 underline-offset-2 hover:underline" onClick={() => onUsePassword()}>
              <KeyRound className="size-4" aria-hidden />{tr("Forgot your PIN? Use email and password")}
            </button>
            <button type="button" className="flex items-center gap-1.5 text-muted underline-offset-2 hover:text-ink hover:underline" onClick={() => setForgetting(true)}>
              <UserRoundX className="size-4" aria-hidden />{device.name ? tr("Not {0}? Use another account", device.name) : tr("Use another account")}
            </button>
          </div>
        )}
      </div>
    </div>
    </>
  );
}
