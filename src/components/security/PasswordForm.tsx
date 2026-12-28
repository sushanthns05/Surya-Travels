import { useState, type FormEvent } from "react";
import type { User } from "firebase/auth";
import { Alert, Button, TextInput } from "@/components/common/ui";
import { useAuth } from "@/contexts/AuthContext";
import { changePassword, needsCurrentPassword, proveCurrentPassword } from "@/app/secretCheck";
import { ApiError } from "@/services/api";
import { authErrorMessage } from "@/services/authErrors";
import { mark, say, tr, useLang } from "@/i18n";
import { SECRET_HISTORY } from "@shared";

const RULE = mark("At least 8 characters, with a letter and a number.");
const problemWith = (p: string) => (p.length < 8 || !/[A-Za-z]/.test(p) || !/\d/.test(p) ? RULE : null);

/**
 * Choosing a new password. `required` when it is too old: the current one is then asked for by itself first, unless it
 * was used to sign in just now, because it may turn out to be new already (set with the reset email).
 */
export function PasswordForm({ user, required, onDone }: { user: User; required?: boolean; onDone: () => void }) {
  useLang();
  const { resetPassword } = useAuth();
  const [askCurrent, setAskCurrent] = useState(() => !required || needsCurrentPassword(user.uid));
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  const currentOnly = required && askCurrent;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (askCurrent && !current) return setError(tr("Enter your current password."));
    const p = currentOnly ? null : problemWith(next);
    if (p) return setError(tr(p));
    if (!currentOnly && next !== again) return setError(tr("The two passwords do not match."));
    setBusy(true);
    setError(null);
    try {
      if (askCurrent) {
        const s = await proveCurrentPassword(user, current);
        if (currentOnly) return s.password.due ? setAskCurrent(false) : onDone();
      }
      await changePassword(user, next);
      onDone();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "failed-precondition") setAskCurrent(true);
        setError(say(err.message));
      } else {
        const code = (err as { code?: string }).code;
        setError(code === "auth/invalid-credential" || code === "auth/wrong-password" ? tr("The current password is not right.") : say(authErrorMessage(err)));
      }
    } finally {
      setBusy(false);
    }
  };
  const forgot = async () => {
    setError(null);
    try {
      await resetPassword(user.email!);
      setSent(true);
    } catch (err) {
      setError(say(authErrorMessage(err)));
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3 text-left" noValidate>
      {/* Lets password managers save the new password under the right account. */}
      <input type="email" autoComplete="username" value={user.email ?? ""} readOnly hidden />
      {askCurrent && <TextInput label={tr("Current password")} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />}
      {!currentOnly && <>
      <TextInput label={tr("New password")} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)}
        hint={`${tr(RULE)} ${tr("It must be different from your last {0} passwords.", SECRET_HISTORY)}`} />
      <TextInput label={tr("Enter the new password again")} type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
      </>}
      {error && <Alert kind="error">{error}</Alert>}
      {sent && <Alert kind="info">{tr("We sent a link to {0}. Set a new password there, then enter it here as your current password.", user.email ?? "")}</Alert>}
      <Button type="submit" block={required} className={required ? "btn-sunrise" : undefined} loading={busy}>{currentOnly ? tr("Continue") : tr("Save new password")}</Button>
      {askCurrent && !sent && (
        <button type="button" onClick={() => void forgot()} className="block text-sm font-medium text-royal-700 underline-offset-2 hover:underline">
          {tr("Forgot your current password? Email me a link")}
        </button>
      )}
    </form>
  );
}
