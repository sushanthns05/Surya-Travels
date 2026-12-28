import { useEffect, useState } from "react";
import { clsx } from "clsx";
import { Clock, KeyRound, ShieldCheck } from "lucide-react";
import { Alert, Button } from "@/components/common/ui";
import { useAuth } from "@/contexts/AuthContext";
import { fingerprintAvailable, removeFingerprint, useQuickDevice } from "@/app/quickSignIn";
import { pinChanged, useSecretState } from "@/app/secretCheck";
import { errorMessage } from "@/services/api";
import { formatDateIST, todayIST } from "@shared";
import { tr, useLang } from "@/i18n";
import { FingerprintArt } from "./lockParts";
import { QuickSetupDialog, type SetupIntent } from "./QuickSetupDialog";

type Note = { kind: "success" | "error"; text: string } | null;

/** In Account → Security: the PIN and fingerprint used to sign in on this device. */
export function QuickSignInSettings() {
  useLang();
  const { user, logout } = useAuth();
  const device = useQuickDevice();
  const mine = device && user && device.uid === user.uid ? device : null;
  const by = useSecretState()?.pin.by;
  const [dialog, setDialog] = useState<SetupIntent | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [canFp, setCanFp] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void fingerprintAvailable().then(setCanFp); }, []);
  if (!user || !mine) return null;

  const open = (intent: SetupIntent) => { setNote(null); setDialog(intent); };
  const dropFingerprint = async () => {
    setBusy(true);
    setNote(null);
    try {
      await removeFingerprint();
      setNote({ kind: "success", text: tr("Fingerprint sign-in is off. Sign in with your PIN.") });
    } catch (e) {
      setNote({ kind: "error", text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card relative space-y-4 overflow-hidden p-5 text-sm" aria-labelledby="quick-title">
      <span className="pointer-events-none absolute -top-16 -right-16 size-40 rounded-full bg-green-300/30 blur-2xl" aria-hidden />
      <div className="relative flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-linear-to-br from-green-400 to-green-600 text-white shadow-[0_6px_16px_-8px_rgba(22,163,74,0.8)]" aria-hidden>
          <ShieldCheck className="size-6" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="quick-title" className="flex flex-wrap items-center gap-2 font-semibold">
            {tr("PIN and fingerprint sign-in")}
            <span className="inline-flex items-center gap-1.5 rounded-full bg-green-100 px-2 py-0.5 text-xs font-bold text-green-800">
              <span className="live-dot size-1.5!" aria-hidden />{tr("On")}
            </span>
          </h2>
          <p className="mt-1 text-muted">{tr("Sign in on this device with your {0}-digit PIN.", mine.pinLength)}</p>
          {by && <p className="mt-1 text-muted">{tr("Choose a new PIN by {0}.", formatDateIST(todayIST(by)))}</p>}
        </div>
      </div>

      <div className="relative flex items-start gap-3 rounded-2xl bg-canvas p-3">
        <Clock className="mt-0.5 size-4 shrink-0 text-sun-600" aria-hidden />
        <p className="text-muted">{tr("For your safety you are signed out when you close Surya Travels, and after an hour. Sign in again with your PIN or fingerprint.")}</p>
      </div>

      {note && <Alert kind={note.kind}>{note.text}</Alert>}

      {canFp && (
        <div className={clsx("relative flex flex-wrap items-center gap-3 rounded-2xl border p-3 transition-colors", mine.fingerprint ? "border-green-300 bg-green-50/60" : "border-sun-500/30 bg-sun-50/60")}>
          <FingerprintArt state={mine.fingerprint ? "success" : "idle"} size={52} />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{tr("Fingerprint sign-in")}</p>
            <p className="text-xs text-muted">{mine.fingerprint ? tr("On for this device.") : tr("Sign in with a touch instead of typing your PIN.")}</p>
          </div>
          {mine.fingerprint
            ? <Button size="sm" variant="outline" loading={busy} onClick={() => void dropFingerprint()}>{tr("Turn off")}</Button>
            : <Button size="sm" className="btn-sunrise" onClick={() => open("fingerprint")}>{tr("Add fingerprint")}</Button>}
        </div>
      )}

      <div className="relative flex flex-wrap gap-2">
        <Button variant="outline" icon={<KeyRound className="size-4" />} onClick={() => open("change")}>{tr("Change PIN")}</Button>
      </div>

      {dialog && (
        <QuickSetupDialog
          user={user}
          intent={dialog}
          canFingerprint={!!canFp}
          onClose={() => setDialog(null)}
          onSignOut={() => { setDialog(null); void logout(); }}
          onDone={(text) => { if (dialog === "change") pinChanged(); setDialog(null); setNote({ kind: "success", text }); }}
        />
      )}
    </section>
  );
}
