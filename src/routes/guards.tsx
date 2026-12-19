import { Navigate, Outlet, useLocation } from "react-router";
import { useAuth } from "@/contexts/AuthContext";
import { Spinner } from "@/components/common/ui";
import type { AdminRole } from "@shared";

/** Waits for Firebase to restore the session before deciding — avoids redirect flashes on reload. */
export function RequireAuth() {
  const { user, initializing } = useAuth();
  const location = useLocation();
  if (initializing) return <Spinner label="Checking your session" className="py-24" />;
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  return <Outlet />;
}

/** UI guard only — every admin operation is authorised again on the server and by security rules. */
export function RequireAdmin({ roles }: { roles?: AdminRole[] }) {
  const { user, role, initializing } = useAuth();
  const location = useLocation();
  if (initializing) return <Spinner label="Checking your access" className="py-24" />;
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  if (!role || (roles && !roles.includes(role))) return <Navigate to="/admin/access" replace />;
  return <Outlet />;
}
