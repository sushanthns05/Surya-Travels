import { useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import { MailCheck } from "lucide-react";
import { Alert, Button, TextInput } from "@/components/common/ui";
import { LogoMark } from "@/components/common/Logo";
import { useAuth } from "@/contexts/AuthContext";
import { authErrorMessage } from "@/services/authErrors";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { emailSchema, registerSchema, zodFieldErrors } from "@shared";
import { isNativeApp } from "@/native/platform";
import { useQuickDevice } from "@/app/quickSignIn";
import { QuickLogin } from "@/components/security/QuickLogin";
import { tr, useLang } from "@/i18n";

type FromState = { from?: { pathname: string; search?: string }; reason?: string; signedOut?: "hour" | "setup" } | null;

function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle?: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="container-page flex justify-center py-10 sm:py-14">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <LogoMark className="mx-auto size-12" />
          <h1 className="mt-4 text-2xl font-bold">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
        </div>
        <div className="card p-6">{children}</div>
        {footer && <div className="mt-4 text-center text-sm text-muted">{footer}</div>}
      </div>
    </div>
  );
}

function GoogleButton({ onError, onSuccess }: { onError: (m: string) => void; onSuccess?: () => void }) {
  const { loginWithGoogle } = useAuth();
  const [busy, setBusy] = useState(false);
  if (isNativeApp()) {
    // Google's sign-in popup cannot run inside the app's WebView.
    return (
      <p className="rounded-xl bg-canvas p-3 text-xs leading-relaxed text-muted">
        Google sign-in is available on the website (suryatravels.web.app). In the app, use your email and password. If you
        created your account with Google, use “Forgot password” once to set a password for the same email.
      </p>
    );
  }
  return (
    <Button
      type="button"
      variant="outline"
      block
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await loginWithGoogle();
          onSuccess?.();
        } catch (e) {
          onError(authErrorMessage(e));
        } finally {
          setBusy(false);
        }
      }}
      icon={
        <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
          <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.7v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z" />
          <path fill="#34A853" d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.2-4 1.2-3.1 0-5.7-2.1-6.6-4.9H1.4v3.1A12 12 0 0 0 12 24z" />
          <path fill="#FBBC05" d="M5.4 14.4a7.2 7.2 0 0 1 0-4.7V6.6h-4a12 12 0 0 0 0 10.8l4-3z" />
          <path fill="#EA4335" d="M12 4.8c1.7 0 3.3.6 4.5 1.8l3.4-3.4A12 12 0 0 0 1.4 6.6l4 3.1C6.3 6.9 8.9 4.8 12 4.8z" />
        </svg>
      }
    >
      Continue with Google
    </Button>
  );
}

function Divider() {
  return <div className="my-5 flex items-center gap-3 text-xs text-muted"><span className="h-px flex-1 bg-line" />or<span className="h-px flex-1 bg-line" /></div>;
}

export function LoginPage() {
  useDocumentTitle("Sign in");
  useLang();
  const { login, user, initializing } = useAuth();
  const device = useQuickDevice();
  const [withPassword, setWithPassword] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [holding, setHolding] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const state = location.state as FromState;
  const dest = state?.from ? `${state.from.pathname}${state.from.search ?? ""}` : "/";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!initializing && user && !holding) return <Navigate to={dest} replace />;
  const why = state?.signedOut === "hour" ? tr("For your safety you were signed out after an hour. Sign in again to continue.") : null;

  // PIN and fingerprint first, when this device has them; the password stays one tap away.
  if (device && !withPassword) {
    return (
      <div className="container-page flex justify-center py-10 sm:py-14">
        <div className="w-full max-w-sm space-y-4">
          {why && <Alert kind="info">{why}</Alert>}
          <QuickLogin device={device} onBusy={setHolding} onSignedIn={() => navigate(dest, { replace: true })}
            onUsePassword={(n) => { setNote(n ?? null); setWithPassword(true); }} />
          <p className="text-center text-sm text-muted">{tr("New to Surya Travels?")} <Link to="/register" state={state} className="font-semibold text-royal-700">{tr("Create an account")}</Link></p>
        </div>
      </div>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!emailSchema.safeParse(email).success) return setError("Enter a valid email address.");
    if (!password) return setError("Enter your password.");
    setBusy(true);
    try {
      await login(email.trim(), password);
      navigate(dest, { replace: true });
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Welcome back" subtitle={state?.reason ?? "Sign in to manage your bookings."} footer={<>New to Surya Travels? <Link to="/register" state={state} className="font-semibold text-royal-700">Create an account</Link></>}>
      {(note || why) && <div className="mb-4"><Alert kind="info">{note ?? why}</Alert></div>}
      {device && (
        <button type="button" onClick={() => { setNote(null); setWithPassword(false); }} className="mb-4 w-full rounded-xl border border-sun-500/40 bg-sun-50/70 px-3 py-2 text-sm font-semibold text-navy-900 hover:bg-sun-50">
          {tr("Sign in with your PIN or fingerprint instead")}
        </button>
      )}
      <form onSubmit={submit} noValidate className="space-y-4">
        <TextInput label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <TextInput label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        <div className="text-right"><Link to="/forgot-password" className="text-sm font-medium text-royal-700">Forgot password?</Link></div>
        {error && <Alert kind="error">{error}</Alert>}
        <Button type="submit" block size="lg" loading={busy}>Sign in</Button>
      </form>
      <Divider />
      <GoogleButton onError={setError} onSuccess={() => navigate(state?.from ? `${state.from.pathname}${state.from.search ?? ""}` : "/account", { replace: true })} />
    </AuthShell>
  );
}

export function RegisterPage() {
  useDocumentTitle("Create account");
  const { register, user, initializing } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const state = location.state as FromState;
  const [form, setForm] = useState({ fullName: "", email: "", phone: "", password: "", confirmPassword: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!initializing && user && !busy) return <Navigate to={state?.from ? `${state.from.pathname}${state.from.search ?? ""}` : "/account"} replace />;

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = registerSchema.safeParse(form);
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error));
    setErrors({});
    setBusy(true);
    try {
      await register({ fullName: parsed.data.fullName, email: parsed.data.email, phone: parsed.data.phone, password: parsed.data.password });
      navigate(state?.from ? `${state.from.pathname}${state.from.search ?? ""}` : "/account", { replace: true, state: { welcome: true } });
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Create your account" subtitle="Book trains, buses and flights, manage trips and get updates." footer={<>Already registered? <Link to="/login" state={state} className="font-semibold text-royal-700">Sign in</Link></>}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <TextInput label="Full name" autoComplete="name" value={form.fullName} onChange={set("fullName")} error={errors.fullName} required />
        <TextInput label="Email" type="email" autoComplete="email" value={form.email} onChange={set("email")} error={errors.email} required />
        <TextInput label="Mobile number" type="tel" inputMode="tel" autoComplete="tel-national" placeholder="10-digit Indian mobile" value={form.phone} onChange={set("phone")} error={errors.phone} required />
        <TextInput label="Password" type="password" autoComplete="new-password" value={form.password} onChange={set("password")} error={errors.password} hint="At least 8 characters with a letter and a number." required />
        <TextInput label="Confirm password" type="password" autoComplete="new-password" value={form.confirmPassword} onChange={set("confirmPassword")} error={errors.confirmPassword} required />
        {error && <Alert kind="error">{error}</Alert>}
        <Button type="submit" block size="lg" loading={busy}>Create account</Button>
        <p className="text-xs text-muted">By creating an account you agree to our <Link to="/policies/terms" className="text-royal-700">terms</Link> and <Link to="/policies/privacy" className="text-royal-700">privacy policy</Link>.</p>
      </form>
      <Divider />
      <GoogleButton onError={setError} onSuccess={() => navigate(state?.from ? `${state.from.pathname}${state.from.search ?? ""}` : "/account", { replace: true })} />
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  useDocumentTitle("Reset password");
  const { resetPassword } = useAuth();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!emailSchema.safeParse(email).success) return setError("Enter a valid email address.");
    setBusy(true);
    setError(null);
    try {
      await resetPassword(email.trim());
    } catch (err) {
      const code = (err as { code?: string }).code;
      // Do not reveal whether an account exists.
      if (code !== "auth/user-not-found") {
        setError(authErrorMessage(err));
        setBusy(false);
        return;
      }
    }
    setSent(true);
    setBusy(false);
  };
  return (
    <AuthShell title="Reset your password" footer={<Link to="/login" className="font-semibold text-royal-700">Back to sign in</Link>}>
      {sent ? (
        <div className="text-center text-sm"><MailCheck className="mx-auto size-10 text-green-600" /><p className="mt-3">If an account exists for <b>{email}</b>, a password reset link is on its way. Check your inbox and spam folder.</p></div>
      ) : (
        <form onSubmit={submit} noValidate className="space-y-4">
          <TextInput label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          {error && <Alert kind="error">{error}</Alert>}
          <Button type="submit" block loading={busy}>Send reset link</Button>
        </form>
      )}
    </AuthShell>
  );
}
