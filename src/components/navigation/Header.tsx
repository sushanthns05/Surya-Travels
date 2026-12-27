import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import { clsx } from "clsx";
import { Bus, ChevronDown, CircleHelp, House, Info, Plane, LayoutDashboard, LogOut, Menu, Ticket, Train, User, X, ScanSearch, Radio, RefreshCw, LockKeyhole } from "lucide-react";
import { Logo } from "@/components/common/Logo";
import { LanguageSwitch } from "@/components/navigation/LanguageSwitch";
import { Button } from "@/components/common/ui";
import { AppVersionButton } from "@/components/update/UpdateNotice";
import { useAuth } from "@/contexts/AuthContext";
import { lockNow, readLock, useLockChanges } from "@/app/appLock";
import { mark, say, tr, useLang } from "@/i18n";
import { FLIGHT_NAV } from "@/components/flights/nav";

const NAV = [
  { to: "/", label: mark("Home"), icon: House, end: true },
  { to: "/trains", label: mark("Trains"), icon: Train },
  { to: "/buses", label: mark("Buses"), icon: Bus },
  { to: "/flights", label: mark("Flights"), icon: Plane },
  { to: "/tracking", label: mark("Live Tracking"), icon: Radio },
  { to: "/account/bookings", label: mark("My Bookings"), icon: Ticket },
  { to: "/help", label: mark("Support"), icon: CircleHelp },
  { to: "/about", label: mark("About us"), icon: Info },
];
/** The amber line under the page you are on, sitting on the header's lower edge. */
const ACTIVE_BAR = "after:absolute after:inset-x-2 after:-bottom-[13px] after:h-0.5 after:rounded-full after:bg-linear-to-r after:from-sun-400 after:to-dawn-500";
/** In the phone menu only: on wider screens PNR Status is in the footer. */
const MORE = [{ to: "/pnr-status", label: mark("PNR Status"), icon: ScanSearch, end: false }];

/** Opens on hover and keyboard focus, and is hidden again after a choice. */
function FlightsMenu() {
  const [shut, setShut] = useState(false);
  return (
    <div className="group relative" onMouseLeave={() => setShut(false)} onBlur={() => setShut(false)}>
      <NavLink to="/flights" className={({ isActive }) => clsx("relative inline-flex items-center gap-1 rounded-md px-2 py-2 text-sm font-medium transition-colors", isActive ? `bg-navy-50 text-navy-900 ${ACTIVE_BAR}` : "text-muted hover:bg-canvas hover:text-ink")}>
        {tr("Flights")}
        <ChevronDown className="size-3.5" aria-hidden />
      </NavLink>
      <div className={clsx("invisible absolute left-0 top-full z-50 w-60 pt-1 opacity-0", !shut && "group-has-[:focus-visible]:visible group-has-[:focus-visible]:opacity-100 group-hover:visible group-hover:opacity-100")}>
        <div className="rounded-xl border border-line bg-white py-1 shadow-[var(--shadow-raised)]" onClick={() => setShut(true)}>
          {FLIGHT_NAV.map((n) => <MenuLink key={n.to} to={n.to} icon={<n.icon className="size-4" />}>{say(n.label)}</MenuLink>)}
        </div>
      </div>
    </div>
  );
}

export function Header() {
  useLang();
  const { user, role, logout, initializing } = useAuth();
  useLockChanges();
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

  const firstName = user?.displayName?.trim().split(/\s+/)[0];
  const initials = (user?.displayName || user?.email || "U").split(/[\s@]/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-white/95 shadow-[0_1px_12px_-6px_rgba(12,26,46,0.15)] backdrop-blur no-print">
      <div className="container-page flex h-16 items-center justify-between gap-2 sm:gap-4">
        <Logo compactTagline />
        <nav className="hidden items-center gap-0.5 whitespace-nowrap xl:flex" aria-label={tr("Main")}>
          {/* The logo leads home too, so Home gives way where the bar is narrow. */}
          {NAV.map((n) => n.to === "/flights" ? <FlightsMenu key={n.to} /> : (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) =>
                clsx("relative rounded-md px-2 py-2 text-sm font-medium transition-colors", n.end && "max-2xl:hidden", isActive ? `bg-navy-50 text-navy-900 ${ACTIVE_BAR}` : "text-muted hover:bg-canvas hover:text-ink")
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
                <span className="hidden max-w-[11rem] truncate text-sm font-medium sm:block">{firstName ? tr("Hi, {0}", firstName) : user.email}</span>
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
                  <AppVersionButton role="menuitem" onClick={() => setMenuOpen(false)} icon={<RefreshCw className="size-4 shrink-0 text-muted" />} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ink hover:bg-canvas" />
                  {readLock(user.uid) && (
                    <button role="menuitem" onClick={() => { setMenuOpen(false); lockNow(user.uid); }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ink hover:bg-canvas">
                      <LockKeyhole className="size-4 shrink-0 text-muted" />{" "}{tr("Lock app")}
                    </button>
                  )}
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
            {[...NAV, ...MORE].map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => clsx("flex items-center gap-3 rounded-lg px-3 py-3 text-sm font-medium", isActive ? "bg-navy-50 text-navy-900" : "text-ink hover:bg-canvas")}>
                <n.icon className="size-5 text-muted" aria-hidden />
                {say(n.label)}
              </NavLink>
            ))}
            <AppVersionButton onClick={() => setMobileOpen(false)} icon={<RefreshCw className="size-5 shrink-0 text-muted" aria-hidden />} className="flex items-center gap-3 rounded-lg px-3 py-3 text-left text-sm font-medium text-ink hover:bg-canvas" />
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
