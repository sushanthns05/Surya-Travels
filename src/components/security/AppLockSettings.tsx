import { useCallback, useEffect, useState } from "react";
import { clsx } from "clsx";
import { KeyRound, Lock, LockKeyhole, ShieldCheck } from "lucide-react";
import { Alert, Button, SelectInput } from "@/components/common/ui";
import { useAuth } from "@/contexts/AuthContext";
import { AWAY_CHOICES, fingerprintAvailable, lockNow, readLock, removeFingerprint, setAway, useLockChanges, type LockKind } from "@/app/appLock";
import { tr, useLang } from "@/i18n";
import { FingerprintArt, LockIcon } from "./lockParts";
import { LockSetupDialog, type LockIntent } from "./LockSetupDialog";

type Note = { kind: "success" | "info"; text: string } | null;

const awayLabel = (m: number) =>
  m === 0 ? tr("Immediately when you leave the app") : m === 1 ? tr("After 1 minute away") : tr("After {0} minutes away", m);

/** In Account → Security: turns the app lock on or off, and sets the fingerprint and how soon it locks again. */
export function AppLockSettings() {
  useLang();
  useLockChanges();
  const { user, logout } = useAuth();
  const uid = user!.uid;
  const lock = readLock(uid);
  const [dialog, setDialog] = useState<{ intent: LockIntent; kind: LockKind } | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [bio, setBio] = useState<boolean | null>(null);
  useEffect(() => { void fingerprintAvailable().then(setBio); }, []);
  const open = (intent: LockIntent, kind: LockKind = lock?.kind ?? "pin") => { setNote(null); setDialog({ intent, kind }); };
  const close = useCallback(() => setDialog(null), []);

  return (
    <section className="card relative space-y-4 overflow-hidden p-5 text-sm" aria-labelledby="app-lock-title">
      <span className={clsx("pointer-events-none absolute -top-16 -right-16 size-40 rounded-full blur-2xl transition-colors duration-700", lock ? "bg-green-300/30" : "bg-sun-300/30")} aria-hidden />
      <div className="relative flex items-start gap-3">
        <span className={clsx("grid size-11 shrink-0 place-items-center rounded-2xl text-navy-950 shadow-[0_6px_16px_-8px_rgba(249,115,22,0.8)] transition-colors duration-500",
          lock ? "bg-linear-to-br from-green-400 to-green-600 text-white" : "bg-linear-to-br from-sun-400 to-dawn-500")} aria-hidden>
          <LockIcon open={!lock} className="size-6" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="app-lock-title" className="flex flex-wrap items-center gap-2 font-semibold">
            {tr("App lock")}
            <span className={clsx("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-bold", lock ? "bg-green-100 text-green-800" : "bg-canvas text-muted")}>
              {lock && <span className="live-dot size-1.5!" aria-hidden />}
              {lock ? tr("On") : tr("Off")}
            </span>
          </h2>
          <p className="mt-1 text-muted">
            {lock
              ? lock.kind === "pin" ? tr("Locked with a PIN. It is asked for each time Surya Travels opens on this device.") : tr("Locked with a password. It is asked for each time Surya Travels opens on this device.")
              : tr("Ask for a PIN or password, and your fingerprint if you like, each time Surya Travels opens on this device.")}
          </p>
        </div>
      </div>

      {note && <Alert kind={note.kind}>{note.text}</Alert>}

      {!lock ? (
        <div className="relative flex flex-wrap gap-2">
          <Button className="btn-sunrise" icon={<KeyRound className="size-4" />} onClick={() => open("setup", "pin")}>{tr("Set a PIN")}</Button>
          <Button variant="outline" icon={<Lock className="size-4" />} onClick={() => open("setup", "password")}>{tr("Set a password")}</Button>
        </div>
      ) : (
        <div className="relative space-y-4">
          <div className={clsx("flex flex-wrap items-center gap-3 rounded-2xl border p-3 transition-colors", lock.bio ? "border-green-500/30 bg-green-50/60" : "border-line")}>
            <FingerprintArt size={48} state={lock.bio ? "success" : "idle"} />
            <div className="min-w-0 flex-1 basis-40">
              <p className="font-medium">{tr("Fingerprint unlock")}</p>
              <p className="text-xs text-muted">
                {bio === false ? tr("Fingerprint unlock is not available in this browser or on this device. Your PIN or password still locks the app.")
                  : lock.bio ? tr("Unlock with your fingerprint, or with your device's face unlock where it has one.")
                  : tr("Your browser asks for your fingerprint once to add it.")}
              </p>
            </div>
            {bio && (lock.bio
              ? <Button size="sm" variant="outline" onClick={() => { removeFingerprint(uid); setNote({ kind: "info", text: tr("Fingerprint unlock is off. Your PIN or password still locks the app.") }); }}>{tr("Turn off fingerprint unlock")}</Button>
              : <Button size="sm" className="btn-sunrise" onClick={() => open("fingerprint")}>{tr("Turn on fingerprint unlock")}</Button>)}
          </div>
          <SelectInput label={tr("Lock again")} value={String(lock.awayMin)} onChange={(e) => setAway(uid, Number(e.target.value))}
            options={AWAY_CHOICES.map((m) => ({ value: String(m), label: awayLabel(m) }))} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" icon={<LockKeyhole className="size-4" />} onClick={() => lockNow(uid)}>{tr("Lock now")}</Button>
            <Button size="sm" variant="outline" onClick={() => open("change")}>{tr("Change PIN or password")}</Button>
            <Button size="sm" variant="outline" className="text-red-700" onClick={() => open("off")}>{tr("Turn off app lock")}</Button>
          </div>
        </div>
      )}
      <p className="relative flex items-start gap-2 text-xs text-muted">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-green-700" aria-hidden />
        {tr("The app lock is kept on this device only. Signing in with your account opens the app without it, and after 10 wrong tries the account is signed out here.")}
      </p>

      {dialog && (
        <LockSetupDialog uid={uid} who={{ email: user!.email ?? "", name: user!.displayName ?? "" }} intent={dialog.intent} kind={dialog.kind} canFingerprint={!!bio}
          onClose={close} onSignOut={() => { close(); void logout(); }}
          onDone={(text) => { close(); setNote({ kind: dialog.intent === "off" ? "info" : "success", text }); }} />
      )}
    </section>
  );
}
