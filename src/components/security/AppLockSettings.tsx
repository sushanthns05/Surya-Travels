import { useEffect, useState, type FormEvent } from "react";
import { Fingerprint, KeyRound, Lock, LockKeyhole, ShieldCheck } from "lucide-react";
import { Alert, Button, SelectInput, TextInput } from "@/components/common/ui";
import { useAuth } from "@/contexts/AuthContext";
import {
  addFingerprint, AWAY_CHOICES, checkSecret, fingerprintAvailable, lockNow, readLock, removeFingerprint, removeLock, setAway, setUpLock,
  useLockChanges, weakSecret, type LockKind,
} from "@/app/appLock";
import { mark, say, tr, useLang } from "@/i18n";
import { waitText } from "./AppLock";

type Step = { to: "setup"; kind: LockKind; change?: boolean } | { to: "change" } | { to: "off" } | null;
type Note = { kind: "success" | "error" | "info"; text: string } | null;

const awayLabel = (m: number) =>
  m === 0 ? tr("Immediately when you leave the app") : m === 1 ? tr("After 1 minute away") : tr("After {0} minutes away", m);

/** In Account → Security: turns the app lock on or off, and sets the fingerprint and how soon it locks again. */
export function AppLockSettings() {
  useLang();
  useLockChanges();
  const { user, logout } = useAuth();
  const uid = user!.uid;
  const lock = readLock(uid);
  const [step, setStep] = useState<Step>(null);
  const [note, setNote] = useState<Note>(null);
  const [bio, setBio] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void fingerprintAvailable().then(setBio); }, []);

  const done = (text: string) => { setStep(null); setNote({ kind: "success", text }); };
  const turnOnBio = async () => {
    setBusy(true);
    setNote(null);
    try {
      await addFingerprint(uid, { email: user!.email ?? "", name: user!.displayName ?? "" });
      setNote({ kind: "success", text: tr("Fingerprint unlock is on.") });
    } catch (e) {
      const cancelled = e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "AbortError");
      setNote({ kind: "error", text: cancelled ? tr("The fingerprint was not added. It was cancelled or took too long.") : say((e as Error).message) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card space-y-4 p-5 text-sm" aria-labelledby="app-lock-title">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-linear-to-br from-sun-400 to-dawn-500 text-navy-950" aria-hidden>
          <LockKeyhole className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="app-lock-title" className="flex flex-wrap items-center gap-2 font-semibold">
            {tr("App lock")}
            <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${lock ? "bg-green-100 text-green-800" : "bg-canvas text-muted"}`}>{lock ? tr("On") : tr("Off")}</span>
          </h2>
          <p className="mt-1 text-muted">
            {lock
              ? lock.kind === "pin" ? tr("Locked with a PIN. It is asked for each time Surya Travels opens on this device.") : tr("Locked with a password. It is asked for each time Surya Travels opens on this device.")
              : tr("Ask for a PIN or password, and your fingerprint if you like, each time Surya Travels opens on this device.")}
          </p>
        </div>
      </div>

      {note && <Alert kind={note.kind}>{note.text}</Alert>}

      {step?.to === "setup" ? (
        <NewSecret kind={step.kind} confirmLabel={step.change ? tr("Save") : tr("Turn on app lock")} onCancel={() => setStep(null)}
          onSave={async (kind, secret) => {
            await setUpLock(uid, kind, secret);
            done(step.change ? (kind === "pin" ? tr("Your new PIN is set.") : tr("Your new password is set.")) : tr("App lock is on."));
          }} />
      ) : step?.to === "change" || step?.to === "off" ? (
        <CurrentSecret uid={uid} kind={lock!.kind} onCancel={() => setStep(null)} onSignOut={() => void logout()}
          onVerified={step.to === "off" ? () => { removeLock(uid); done(tr("App lock is off.")); } : () => setStep({ to: "setup", kind: lock!.kind, change: true })}
          changing={step.to === "change"} />
      ) : !lock ? (
        <div className="flex flex-wrap gap-2">
          <Button icon={<KeyRound className="size-4" />} onClick={() => { setNote(null); setStep({ to: "setup", kind: "pin" }); }}>{tr("Set a PIN")}</Button>
          <Button variant="outline" icon={<Lock className="size-4" />} onClick={() => { setNote(null); setStep({ to: "setup", kind: "password" }); }}>{tr("Set a password")}</Button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="flex items-center gap-2 font-medium"><Fingerprint className="size-5 text-sun-600" aria-hidden /> {tr("Fingerprint unlock")}</p>
              {bio && (lock.bio
                ? <Button size="sm" variant="outline" onClick={() => { removeFingerprint(uid); setNote({ kind: "info", text: tr("Fingerprint unlock is off. Your PIN or password still locks the app.") }); }}>{tr("Turn off fingerprint unlock")}</Button>
                : <Button size="sm" loading={busy} onClick={() => void turnOnBio()}>{tr("Turn on fingerprint unlock")}</Button>)}
            </div>
            <p className="mt-1 text-xs text-muted">
              {bio === false ? tr("Fingerprint unlock is not available in this browser or on this device. Your PIN or password still locks the app.")
                : lock.bio ? tr("Unlock with your fingerprint, or with your device's face unlock where it has one.")
                : tr("Your browser asks for your fingerprint once to add it.")}
            </p>
          </div>
          <SelectInput label={tr("Lock again")} value={String(lock.awayMin)} onChange={(e) => setAway(uid, Number(e.target.value))}
            options={AWAY_CHOICES.map((m) => ({ value: String(m), label: awayLabel(m) }))} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" icon={<LockKeyhole className="size-4" />} onClick={() => lockNow(uid)}>{tr("Lock now")}</Button>
            <Button size="sm" variant="outline" onClick={() => { setNote(null); setStep({ to: "change" }); }}>{tr("Change PIN or password")}</Button>
            <Button size="sm" variant="outline" className="text-red-700" onClick={() => { setNote(null); setStep({ to: "off" }); }}>{tr("Turn off app lock")}</Button>
          </div>
        </div>
      )}
      <p className="flex items-start gap-2 text-xs text-muted">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-green-700" aria-hidden />
        {tr("The app lock is kept on this device only. Signing in with your account opens the app without it, and after 10 wrong tries the account is signed out here.")}
      </p>
    </section>
  );
}

/** A new PIN or password, typed twice. */
function NewSecret({ kind: first, confirmLabel, onSave, onCancel }: { kind: LockKind; confirmLabel: string; onSave: (kind: LockKind, secret: string) => Promise<void>; onCancel: () => void }) {
  const [kind, setKind] = useState(first);
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [error, setError] = useState<{ a?: string; b?: string }>({});
  const [busy, setBusy] = useState(false);
  const pin = kind === "pin";
  const clean = (v: string) => (pin ? v.replace(/\D/g, "").slice(0, 6) : v);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const weak = weakSecret(kind, a);
    if (weak) return setError({ a: weak });
    if (a !== b) return setError({ b: mark("The two entries do not match.") });
    setBusy(true);
    try {
      await onSave(kind, a);
    } catch (err) {
      setError({ a: (err as Error).message });
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl bg-canvas/60 p-4" noValidate>
      <div role="radiogroup" aria-label={tr("Lock with")} className="flex gap-2">
        {(["pin", "password"] as const).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => { setKind(k); setA(""); setB(""); setError({}); }}
            className={`rounded-full border px-3 py-1 text-sm font-medium ${kind === k ? "border-sun-500 bg-sun-50 text-navy-900" : "border-line bg-white text-muted hover:border-sun-400"}`}>
            {k === "pin" ? tr("Use a PIN") : tr("Use a password")}
          </button>
        ))}
      </div>
      <TextInput label={pin ? tr("New PIN") : tr("New password")} type="password" autoComplete="off" inputMode={pin ? "numeric" : undefined} maxLength={pin ? 6 : 128}
        value={a} onChange={(e) => setA(clean(e.target.value))} error={error.a}
        hint={pin ? tr("4 to 6 digits. Avoid repeated or consecutive digits.") : tr("At least 8 characters, with a letter and a number.")} />
      <TextInput label={tr("Enter it again")} type="password" autoComplete="off" inputMode={pin ? "numeric" : undefined} maxLength={pin ? 6 : 128}
        value={b} onChange={(e) => setB(clean(e.target.value))} error={error.b} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={busy}>{confirmLabel}</Button>
        <Button variant="outline" onClick={onCancel}>{tr("Cancel")}</Button>
      </div>
    </form>
  );
}

/** The PIN or password in use, before it is changed or turned off. Wrong tries count as on the lock screen. */
function CurrentSecret({ uid, kind, changing, onVerified, onCancel, onSignOut }: { uid: string; kind: LockKind; changing: boolean; onVerified: () => void; onCancel: () => void; onSignOut: () => void }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const pin = kind === "pin";
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!value) return;
    setBusy(true);
    const r = await checkSecret(uid, value);
    setBusy(false);
    setValue("");
    if (r.ok) return onVerified();
    if (r.signOut) return onSignOut();
    setError(r.waitMs ? tr("Too many wrong tries. Try again in {0}.", waitText(r.waitMs))
      : pin ? tr("Wrong PIN. {0} tries left before you are signed out on this device.", r.left)
      : tr("Wrong password. {0} tries left before you are signed out on this device.", r.left));
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl bg-canvas/60 p-4" noValidate>
      <TextInput label={pin ? tr("Current PIN") : tr("Current password")} type="password" autoComplete="off" inputMode={pin ? "numeric" : undefined}
        value={value} onChange={(e) => setValue(pin ? e.target.value.replace(/\D/g, "").slice(0, 6) : e.target.value)} error={error} autoFocus />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={busy} variant={changing ? "primary" : "danger"}>{changing ? tr("Continue") : tr("Turn off app lock")}</Button>
        <Button variant="outline" onClick={onCancel}>{tr("Cancel")}</Button>
      </div>
    </form>
  );
}
