import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import { clsx } from "clsx";
import { Bus, ChevronDown, CircleHelp, House, LayoutDashboard, LogOut, Menu, Ticket, Train, User, X, ScanSearch, Radio } from "lucide-react";
import { Logo } from "@/components/common/Logo";
import { LanguageSwitch } from "@/components/navigation/LanguageSwitch";
import { Button } from "@/components/common/ui";
import { useAuth } from "@/contexts/AuthContext";
import { mark, say, tr, useLang } from "@/i18n";

const NAV = [
  { to: "/", label: mark("Home"), icon: House, end: true },
  { to: "/trains", label: mark("Trains"), icon: Train },
  { to: "/buses", label: mark("Buses"), icon: Bus },
  { to: "/account/bookings", label: mark("My Bookings"), icon: Ticket },
  { to: "/pnr-status", label: mark("PNR Status"), icon: ScanSearch },
  { to: "/tracking", label: mark("Live Tracking"), icon: Radio },
  { to: "/help", label: mark("Help & Support"), icon: CircleHelp },
];

export function Header() {
  useLang();
  const { user, role, logout, initializing } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    setMobileOpen(false);
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => menuRef.current && !menuRef.current.contains(e.target as Node) && setMenuOpen(false);
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const doLogout = async () => {
    await logout();
    navigate("/");
  };

  const initials = (user?.displayName || user?.email || "U").split(/[\s@]/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-white/95 backdrop-blur no-print">
      <div className="container-page flex h-16 items-center justify-between gap-2 sm:gap-4">
        <Logo compactTagline />
        <nav className="hidden items-center gap-0.5 whitespace-nowrap xl:flex" aria-label={tr("Main")}>
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) =>
                clsx("rounded-md px-2 py-2 text-sm font-medium transition-colors", isActive ? "bg-navy-50 text-navy-900" : "text-muted hover:text-ink")
              }
            >
              {say(n.label)}
            </NavLink>
          ))}
        </nav>
        <div className="flex items-center gap-1 sm:gap-2">
          <LanguageSwitch />
          {initializing ? (
            <div className="h-9 w-9 sm:w-24 animate-pulse rounded-lg bg-canvas" aria-hidden />
          ) : user ? (
            <div className="relative" ref={menuRef}>
              <button
                onClick={() => setMenuOpen((v) => !v)}
                className="flex items-center gap-2 rounded-lg border border-line p-1 hover:bg-canvas sm:pr-2"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
              >
                <span className="grid size-7 place-items-center rounded-md bg-navy-900 text-xs font-bold text-white">{initials}</span>
                <span className="hidden max-w-[9rem] truncate text-sm font-medium sm:block">{user.displayName || user.email}</span>
                <ChevronDown className="size-4 text-muted max-sm:hidden" aria-hidden />
              </button>
              {menuOpen && (
                <div role="menu" className="absolute right-0 mt-2 w-56 overflow-hidden rounded-xl border border-line bg-white py-1 shadow-[var(--shadow-raised)]">
                  <div className="border-b border-line px-3 py-2">
                    <p className="truncate text-sm font-semibold">{user.displayName || tr("Traveller")}</p>
                    <p className="truncate text-xs text-muted">{user.email}</p>
                  </div>
                  <MenuLink to="/account" icon={<User className="size-4" />}>{tr("My account")}</MenuLink>
                  <MenuLink to="/account/bookings" icon={<Ticket className="size-4" />}>{tr("My bookings")}</MenuLink>
                  {role && <MenuLink to="/admin" icon={<LayoutDashboard className="size-4" />}>{tr("Admin dashboard")}</MenuLink>}
                  <button role="menuitem" onClick={doLogout} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-red-700 hover:bg-red-50">
                    <LogOut className="size-4" />{" "}{tr("Sign out")}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="hidden items-center gap-2 sm:flex">
              <Link to="/login" state={{ from: location }} className="rounded-lg px-3 py-2 text-sm font-semibold text-navy-900 hover:bg-canvas">{tr("Login")}</Link>
              <Link to="/register"><Button size="sm">{tr("Register")}</Button></Link>
            </div>
          )}
          <button className="rounded-lg p-2 text-ink hover:bg-canvas xl:hidden" onClick={() => setMobileOpen((v) => !v)} aria-label={mobileOpen ? tr("Close menu") : tr("Open menu")} aria-expanded={mobileOpen}>
            {mobileOpen ? <X className="size-6" /> : <Menu className="size-6" />}
          </button>
        </div>
      </div>
      {mobileOpen && (
        <nav className="border-t border-line bg-white xl:hidden" aria-label={tr("Mobile")}>
          <div className="container-page grid gap-1 py-3">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => clsx("flex items-center gap-3 rounded-lg px-3 py-3 text-sm font-medium", isActive ? "bg-navy-50 text-navy-900" : "text-ink hover:bg-canvas")}>
                <n.icon className="size-5 text-muted" aria-hidden />
                {say(n.label)}
              </NavLink>
            ))}
            {!user && !initializing && (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Link to="/login"><Button variant="outline" block>{tr("Login")}</Button></Link>
                <Link to="/register"><Button block>{tr("Register")}</Button></Link>
              </div>
            )}
          </div>
        </nav>
      )}
    </header>
  );
}

function MenuLink({ to, icon, children }: { to: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <Link role="menuitem" to={to} className="flex items-center gap-2 px-3 py-2 text-sm text-ink hover:bg-canvas">
      <span className="text-muted">{icon}</span>
      {children}
    </Link>
  );
}
