import { useState } from "react";
import { Link, NavLink, Route, Routes, useLocation } from "react-router";
import { clsx } from "clsx";
import { Armchair, BarChart3, FileQuestion, Building2, MapPinned, CalendarClock, FileText, LifeBuoy, LogOut, Menu, Radio, Route as RouteIcon, ScrollText, Settings, Tag, Ticket, Train, Bus, Users, Wallet, X, ExternalLink, ClipboardList, BadgeCheck, Plane, Store , Zap, UtensilsCrossed, ShieldCheck } from "lucide-react";
import { Logo } from "@/components/common/Logo";
import { Badge } from "@/components/common/ui";
import { useAuth } from "@/contexts/AuthContext";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import type { AdminRole } from "@shared";
import { AdminOverview } from "./AdminOverview";
import { AdminTrains } from "./AdminTrains";
import { AdminBuses } from "./AdminBuses";
import { AdminRoutes } from "./AdminRoutes";
import { AdminStations } from "./AdminStations";
import { AdminTatkal } from "./AdminTatkal";
import { AdminQuotas } from "./AdminQuotas";
import { AdminSchedules } from "./AdminSchedules";
import { AdminBookings } from "./AdminBookings";
import { AdminTrainChart } from "./AdminTrainChart";
import { AdminCounterBooking } from "./AdminCounterBooking";
import { AdminPaymentApprovals } from "./AdminPaymentApprovals";
import { AdminRefunds } from "./AdminRefunds";
import { AdminClaims } from "./AdminClaims";
import { AdminMeals } from "./AdminMeals";
import { AdminInsurance } from "./AdminInsurance";
import { AdminUsers } from "./AdminUsers";
import { AdminCoupons } from "./AdminCoupons";
import { AdminContent } from "./AdminContent";
import { AdminSupport } from "./AdminSupport";
import { AdminAudit } from "./AdminAudit";
import { AdminSettings } from "./AdminSettings";
import { AdminLiveTracking } from "./AdminLiveTracking";
import { AdminAviation } from "./AdminAviation";

const ROLE_LABEL: Record<AdminRole, string> = { super_admin: "Super Admin", ops_admin: "Operations Admin", support: "Support Agent" };
const ALL: AdminRole[] = ["super_admin", "ops_admin", "support"];
const OPS: AdminRole[] = ["super_admin", "ops_admin"];

const NAV: { to: string; label: string; icon: typeof BarChart3; roles: AdminRole[] }[] = [
  { to: "", label: "Overview", icon: BarChart3, roles: ALL },
  { to: "live-tracking", label: "Live tracking", icon: Radio, roles: ALL },
  { to: "payment-approvals", label: "Payment approvals", icon: BadgeCheck, roles: ALL },
  { to: "bookings", label: "Bookings", icon: Ticket, roles: ALL },
  { to: "charts", label: "Passenger charts", icon: ClipboardList, roles: ALL },
  { to: "counter", label: "Counter booking", icon: Store, roles: OPS },
  { to: "tatkal", label: "Tatkal", icon: Zap, roles: ALL },
  { to: "quotas", label: "Quotas", icon: Armchair, roles: ALL },
  { to: "claims", label: "Refund claims", icon: FileQuestion, roles: ALL },
  { to: "refunds", label: "Refunds", icon: Wallet, roles: ALL },
  { to: "meals", label: "Meals", icon: UtensilsCrossed, roles: ALL },
  { to: "insurance", label: "Insurance", icon: ShieldCheck, roles: ALL },
  { to: "trains", label: "Trains", icon: Train, roles: ALL },
  { to: "buses", label: "Buses & operators", icon: Bus, roles: ALL },
  { to: "aviation", label: "Aviation", icon: Plane, roles: ALL },
  { to: "stations", label: "Stations", icon: MapPinned, roles: ALL },
  { to: "routes", label: "Routes", icon: RouteIcon, roles: ALL },
  { to: "schedules", label: "Schedules & inventory", icon: CalendarClock, roles: ALL },
  { to: "users", label: "Users", icon: Users, roles: ALL },
  { to: "support", label: "Support tickets", icon: LifeBuoy, roles: ALL },
  { to: "coupons", label: "Coupons", icon: Tag, roles: ALL },
  { to: "content", label: "Content", icon: FileText, roles: OPS },
  { to: "audit", label: "Audit logs", icon: ScrollText, roles: OPS },
  { to: "settings", label: "Settings", icon: Settings, roles: OPS },
];

export default function AdminApp() {
  useDocumentTitle("Admin");
  const { role, user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const nav = NAV.filter((n) => role && n.roles.includes(role));
  const canEdit = role === "super_admin" || role === "ops_admin";

  return (
    <div className="min-h-dvh bg-canvas lg:grid lg:grid-cols-[16rem_1fr]">
      <aside className={clsx("fixed inset-y-0 left-0 z-40 flex w-64 -translate-x-full flex-col bg-navy-900 text-white transition-transform lg:sticky lg:top-0 lg:h-screen lg:translate-x-0", open && "translate-x-0")} aria-label="Admin navigation">
        <div className="flex h-16 items-center justify-between px-4">
          <Logo light />
          <button className="lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu"><X className="size-5" /></button>
        </div>
        <nav className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 py-2">
          {nav.map((n) => (
            <NavLink
              key={n.to}
              to={`/admin${n.to ? `/${n.to}` : ""}`}
              end={!n.to}
              onClick={() => setOpen(false)}
              className={({ isActive }) => clsx("flex items-center gap-3 rounded-lg px-3 py-2 text-sm", isActive ? "bg-white/10 font-semibold text-white" : "text-white/70 hover:bg-white/5 hover:text-white")}
            >
              <n.icon className="size-4" aria-hidden /> {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="shrink-0 border-t border-white/10 p-4 text-xs text-white/70">
          <p className="truncate">{user?.email}</p>
          <p className="mt-0.5 font-semibold text-sun-400">{role ? ROLE_LABEL[role] : ""}</p>
          <div className="mt-3 flex gap-3">
            <Link to="/" className="inline-flex items-center gap-1 hover:text-white"><ExternalLink className="size-3.5" /> Website</Link>
            <button onClick={() => void logout()} className="inline-flex items-center gap-1 hover:text-white"><LogOut className="size-3.5" /> Sign out</button>
          </div>
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-navy-950/40 lg:hidden" onClick={() => setOpen(false)} aria-hidden />}
      <div className="min-w-0">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-white px-4 lg:px-6">
          <button className="lg:hidden" onClick={() => setOpen(true)} aria-label="Open admin menu"><Menu className="size-5" /></button>
          <h1 className="text-sm font-semibold text-muted">
            <Building2 className="mr-1 inline size-4" /> Surya Travels administration
          </h1>
          {!canEdit && <Badge tone="amber" className="ml-auto">Read-only role</Badge>}
        </header>
        <main className="p-4 lg:p-6" key={location.pathname}>
          <Routes>
            <Route index element={<AdminOverview />} />
            <Route path="live-tracking" element={<AdminLiveTracking />} />
            <Route path="payment-approvals" element={<AdminPaymentApprovals />} />
            <Route path="bookings" element={<AdminBookings />} />
            <Route path="charts" element={<AdminTrainChart />} />
            <Route path="counter" element={<AdminCounterBooking />} />
            <Route path="claims" element={<AdminClaims />} />
            <Route path="meals" element={<AdminMeals />} />
            <Route path="insurance" element={<AdminInsurance />} />
            <Route path="refunds" element={<AdminRefunds />} />
            <Route path="trains" element={<AdminTrains />} />
            <Route path="buses" element={<AdminBuses />} />
            <Route path="aviation" element={<AdminAviation />} />
            <Route path="stations" element={<AdminStations />} />
            <Route path="tatkal" element={<AdminTatkal />} />
            <Route path="quotas" element={<AdminQuotas />} />
            <Route path="routes" element={<AdminRoutes />} />
            <Route path="schedules" element={<AdminSchedules />} />
            <Route path="users" element={<AdminUsers />} />
            <Route path="support" element={<AdminSupport />} />
            <Route path="coupons" element={<AdminCoupons />} />
            <Route path="content" element={<AdminContent />} />
            <Route path="audit" element={<AdminAudit />} />
            <Route path="settings" element={<AdminSettings />} />
            <Route path="*" element={<p className="text-sm text-muted">Page not found.</p>} />
          </Routes>
        </main>
      </div>
    </div>
  );
}

export function useCanEdit(): boolean {
  const { role } = useAuth();
  return role === "super_admin" || role === "ops_admin";
}
