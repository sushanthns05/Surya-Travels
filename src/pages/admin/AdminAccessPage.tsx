import { useState } from "react";
import { Link, Navigate } from "react-router";
import { ShieldAlert } from "lucide-react";
import { Alert, Button, EmptyState } from "@/components/common/ui";
import { useAuth } from "@/contexts/AuthContext";
import { customerApi, errorMessage } from "@/services/api";

/**
 * Shown to signed-in users without an admin role. The only self-service action is the one-time Super Admin
 * bootstrap, which the server allows solely for verified emails the project owner configured at deploy time.
 */
export default function AdminAccessPage() {
  const { role, user, refreshClaims } = useAuth();
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (role) return <Navigate to="/admin" replace />;

  const claim = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await customerApi("bootstrapSuperAdmin");
      await refreshClaims();
      setMsg({ kind: "success", text: "Super Admin access granted. Opening the dashboard…" });
    } catch (e) {
      setMsg({ kind: "error", text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="container-page max-w-2xl py-12">
      <EmptyState icon={<ShieldAlert className="size-6" />} title="Administrator access required" action={<Link to="/"><Button variant="outline">Back to website</Button></Link>}>
        <p>Your account ({user?.email}) does not have an administrator role. Roles are granted by a Super Admin and enforced on our servers.</p>
      </EmptyState>
      <div className="card mt-6 p-5 text-sm">
        <h2 className="font-semibold">Project owner: first-time setup</h2>
        <p className="mt-1 text-muted">If you are the project owner and your verified email is listed in the server's <code>BOOTSTRAP_ADMIN_EMAILS</code> configuration, you can claim the first Super Admin role once. This stops working as soon as a Super Admin exists.</p>
        {!user?.emailVerified && <Alert kind="warning" className="mt-3">Verify your email address first.</Alert>}
        {msg && <Alert kind={msg.kind} className="mt-3">{msg.text}</Alert>}
        <Button className="mt-4" variant="secondary" onClick={claim} loading={busy} disabled={!user?.emailVerified}>Claim Super Admin</Button>
      </div>
    </div>
  );
}
