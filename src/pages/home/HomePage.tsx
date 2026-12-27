import { Link } from "react-router";
import { ArrowRight, BadgeCheck, Bus, CircleHelp, Clock, CreditCard, Headphones, LockKeyhole, MapPinned, Plane, Search, ShieldCheck, Ticket, Train, Armchair, Smartphone } from "lucide-react";
import { SearchWidget } from "@/components/booking/SearchWidget";
import { SunriseHero } from "@/components/common/SunriseHero";
import { useAsync } from "@/hooks/useAsync";
import { DEFAULT_SUPPORT, getFaqs, getPublicSettings } from "@/services/content";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { addDays, getCity, getStation, todayIST } from "@shared";
import { Spinner } from "@/components/common/ui";
import { NewTimetableBanner } from "@/components/home/NewTimetableBanner";
import { LiveActivity } from "@/components/home/LiveActivity";
import { mark, say, tr, useLang } from "@/i18n";

const POPULAR_TRAINS = [
  ["SBC", "MYS"],
  ["SBC", "MAS"],
  ["SBC", "KCG"],
  ["CSMT", "PUNE"],
  ["SC", "BZA"],
  ["MAS", "CBE"],
  ["SBC", "ERS"],
  ["NDLS", "CSMT"],
] as const;

const POPULAR_BUSES = [
  ["bengaluru", "mysuru"],
  ["bengaluru", "chennai"],
  ["bengaluru", "hyderabad"],
  ["bengaluru", "mangaluru"],
  ["mumbai", "pune"],
  ["hyderabad", "vijayawada"],
  ["bengaluru", "kochi"],
  ["delhi", "jaipur"],
] as const;

export function HomePage() {
  useLang();
  useDocumentTitle("");
  const tomorrow = addDays(todayIST(), 1);
  return (
    <>
      <NewTimetableBanner />
      <SunriseHero
        scene="train"
        eyebrow={tr("Trains, buses and flights, all in one place")}
        title={tr("Where would you like to travel?")}
        subtitle={tr("Discover, compare and book your next journey with Surya Travels.")}
      >
        <SearchWidget />
      </SunriseHero>

      <LiveActivity />
      <section className="container-page mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Link
          to="/tracking/trains"
          className="card card-lift group flex items-center justify-between gap-4 rounded-2xl border-line bg-white p-5 hover:border-navy-900"
        >
          <div className="flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-full bg-navy-900 text-white">
              <Train className="size-5" aria-hidden />
            </span>
            <div>
              <h2 className="font-semibold text-navy-900">{tr("Track Your Train")}</h2>
              <p className="text-xs text-muted">{tr("Check running status, station timeline & delays")}</p>
            </div>
          </div>
          <ArrowRight className="size-4 shrink-0 text-navy-900 transition-transform group-hover:translate-x-1 motion-reduce:transition-none" aria-hidden />
        </Link>
        <Link
          to="/tracking/buses"
          className="card card-lift group flex items-center justify-between gap-4 rounded-2xl border-line bg-white p-5 hover:border-emerald-600"
        >
          <div className="flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-full bg-emerald-600 text-white">
              <Bus className="size-5" aria-hidden />
            </span>
            <div>
              <h2 className="font-semibold text-navy-900">{tr("Track Your Bus")}</h2>
              <p className="text-xs text-muted">{tr("View live GPS location, ETA & next stop")}</p>
            </div>
          </div>
          <ArrowRight className="size-4 shrink-0 text-emerald-700 transition-transform group-hover:translate-x-1 motion-reduce:transition-none" aria-hidden />
        </Link>
        <Link to="/flights" className="card card-lift group flex items-center justify-between gap-4 rounded-2xl border-line bg-white p-5 hover:border-royal-600 sm:col-span-2 lg:col-span-1">
          <div className="flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-full bg-royal-600 text-white">
              <Plane className="size-5" aria-hidden />
            </span>
            <div>
              <h2 className="font-semibold text-navy-900">{tr("Flights")}</h2>
              <p className="text-xs text-muted">{tr("Flights across India and the world")}</p>
            </div>
          </div>
          <ArrowRight className="size-4 shrink-0 text-royal-700 transition-transform group-hover:translate-x-1 motion-reduce:transition-none" aria-hidden />
        </Link>
      </section>

      <section className="container-page mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <RouteList title={tr("Popular train routes")} icon={<Train className="size-5" />}>
          {POPULAR_TRAINS.map(([f, t]) => (
            <RouteLink key={f + t} href={`/trains/search?from=${f}&to=${t}&date=${tomorrow}`} from={getStation(f)?.city ?? f} to={getStation(t)?.city ?? t} sub={`${f} → ${t}`} />
          ))}
        </RouteList>
        <RouteList title={tr("Popular bus routes")} icon={<Bus className="size-5" />}>
          {POPULAR_BUSES.map(([f, t]) => (
            <RouteLink key={f + t} href={`/buses/search?from=${f}&to=${t}&date=${tomorrow}&pax=1`} from={getCity(f)?.name ?? f} to={getCity(t)?.name ?? t} sub={tr("AC & non-AC · sleeper & seater")} />
          ))}
        </RouteList>
      </section>

      <section className="container-page mt-16">
        <SectionTitle eyebrow={tr("Why Surya Travels")} title={tr("Built around a booking you can trust")} />
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Feature icon={<Search />} title={tr("Trains and buses together")}>{tr("Compare rail and road options for the same journey without switching sites.")}</Feature>
          <Feature icon={<Armchair />} title={tr("Pick your exact seat")}>{tr("Interactive bus seat maps with live holds so the seat you pick is the seat you get.")}</Feature>
          <Feature icon={<LockKeyhole />} title={tr("Fares checked on our servers")}>{tr("Every amount is recalculated server-side before payment — no surprises at checkout.")}</Feature>
          <Feature icon={<BadgeCheck />} title={tr("Clear, honest status")}>{tr("Booking, payment and refund states are shown exactly as recorded — never assumed.")}</Feature>
        </div>
      </section>

      <section className="container-page mt-16">
        <SectionTitle eyebrow={tr("How it works")} title={tr("Book in four simple steps")} />
        <ol className="mt-8 grid gap-4 md:grid-cols-4">
          {[
            { icon: <MapPinned />, t: mark("Search"), d: mark("Enter where you're going and when.") },
            { icon: <Ticket />, t: mark("Choose"), d: mark("Pick a train class or your bus seats.") },
            { icon: <CreditCard />, t: mark("Pay securely"), d: mark("UPI, cards and net banking via our payment partner.") },
            { icon: <Smartphone />, t: mark("Travel"), d: mark("Download your e-ticket or show it on your phone.") },
          ].map((s, i) => (
            <li key={s.t} className="card card-lift relative overflow-hidden rounded-2xl p-5">
              <span className="absolute inset-x-0 top-0 h-1 bg-linear-to-r from-sun-400 via-dawn-500 to-dusk-700" aria-hidden />
              <span className="absolute right-4 top-3 bg-linear-to-b from-sun-400 to-dawn-500 bg-clip-text font-display text-3xl font-extrabold text-transparent opacity-70" aria-hidden>{i + 1}</span>
              <span className="grid size-11 place-items-center rounded-full bg-royal-50 text-royal-700 [&>svg]:size-5">{s.icon}</span>
              <h3 className="mt-3 font-semibold">{say(s.t)}</h3>
              <p className="mt-1 text-sm text-muted">{say(s.d)}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="container-page mt-16 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="card rounded-2xl p-6">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-lg bg-green-50 text-green-700"><ShieldCheck className="size-5" /></span>
            <h2 className="text-lg font-semibold">{tr("Travel safety")}</h2>
          </div>
          <ul className="mt-4 space-y-2.5 text-sm text-ink">
            {[
              mark("Carry a valid government photo ID matching the passenger name on your ticket."),
              mark("Reach the boarding point at least 15 minutes (bus) or 30 minutes (train) before departure."),
              mark("Ladies-reserved bus seats are marked on the seat map and can be booked only for women passengers."),
              mark("Keep your booking reference private; Surya Travels will never ask for your OTP or password."),
              mark("In an emergency dial 112 (national emergency) or 139 (railway helpline)."),
            ].map((t) => (
              <li key={t} className="flex gap-2"><BadgeCheck className="mt-0.5 size-4 shrink-0 text-green-600" aria-hidden />{say(t)}</li>
            ))}
          </ul>
        </div>
        <SupportCard />
      </section>

      <section className="container-page mt-16">
        <SectionTitle eyebrow={tr("FAQs")} title={tr("Frequently asked questions")} />
        <FaqList limit={5} />
        <div className="mt-4 text-center">
          <Link to="/help" className="inline-flex items-center gap-1 text-sm font-semibold text-royal-700 hover:underline">
            {tr("All help topics")}{" "}<ArrowRight className="size-4" />
          </Link>
        </div>
      </section>
    </>
  );
}

function SectionTitle({ eyebrow, title }: { eyebrow: string; title: string }) {
  return (
    <div>
      <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-700">
        <span className="h-1 w-6 rounded-full bg-linear-to-r from-sun-400 to-dawn-500" aria-hidden />
        {eyebrow}
      </p>
      <h2 className="mt-1 text-2xl font-bold">{title}</h2>
    </div>
  );
}

function RouteList({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="card rounded-2xl p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold"><span className="grid size-8 place-items-center rounded-full bg-sun-50 text-sun-600 [&>svg]:size-4">{icon}</span>{title}</h2>
      <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">{children}</div>
    </div>
  );
}

function RouteLink({ href, from, to, sub }: { href: string; from: string; to: string; sub: string }) {
  return (
    <Link to={href} className="group flex items-center justify-between rounded-xl border border-line px-3 py-2.5 transition-colors hover:border-sun-500/60 hover:bg-sun-50/60">
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold">{from} → {to}</span>
        <span className="block truncate text-xs text-muted">{sub}</span>
      </span>
      <ArrowRight className="size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-sun-600 motion-reduce:transition-none" aria-hidden />
    </Link>
  );
}

function Feature({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="card card-lift rounded-2xl p-5">
      <span className="grid size-11 place-items-center rounded-full bg-sun-50 text-sun-600 [&>svg]:size-5">{icon}</span>
      <h3 className="mt-3 font-semibold">{title}</h3>
      <p className="mt-1 text-sm text-muted">{children}</p>
    </div>
  );
}

function SupportCard() {
  useLang();
  const { data } = useAsync(getPublicSettings, []);
  const support = data?.support ?? DEFAULT_SUPPORT;
  return (
    <div className="card rounded-2xl p-6">
      <div className="flex items-center gap-3">
        <span className="grid size-10 place-items-center rounded-lg bg-royal-50 text-royal-700"><Headphones className="size-5" /></span>
        <h2 className="text-lg font-semibold">{tr("Customer support")}</h2>
      </div>
      <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="text-muted">{tr("Email")}</dt><dd className="font-medium">{support.email}</dd></div>
        <div><dt className="text-muted">{tr("Phone")}</dt><dd className="font-medium">{support.phone}</dd></div>
        <div className="sm:col-span-2"><dt className="flex items-center gap-1 text-muted"><Clock className="size-3.5" />{" "}{tr("Hours")}</dt><dd className="font-medium">{support.hours}</dd></div>
      </dl>
      <div className="mt-5 flex flex-wrap gap-2">
        <Link to="/help#contact" className="inline-flex h-10 items-center gap-2 rounded-lg bg-navy-900 px-4 text-sm font-semibold text-white hover:bg-navy-800"><CircleHelp className="size-4" />{" "}{tr("Raise a request")}</Link>
        <Link to="/pnr-status" className="inline-flex h-10 items-center rounded-lg border border-line px-4 text-sm font-semibold hover:bg-canvas">{tr("Check booking status")}</Link>
      </div>
    </div>
  );
}

export function FaqList({ limit }: { limit?: number }) {
  useLang();
  const { data, loading } = useAsync(getFaqs, []);
  if (loading) return <Spinner label={tr("Loading FAQs")} />;
  const items = (data ?? []).slice(0, limit ?? 100);
  if (!items.length) return <p className="mt-6 text-sm text-muted">{tr("FAQs will appear here once published by the Surya Travels team.")}</p>;
  return (
    <div className="mt-6 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white shadow-[var(--shadow-card)]">
      {items.map((f) => (
        <details key={f.id} className="group px-5 py-4 transition-colors open:bg-sun-50/40 [&_summary::-webkit-details-marker]:hidden">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium">
            {f.question}
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-canvas text-lg leading-none text-muted transition-transform group-open:rotate-45 group-open:bg-sun-400/25 group-open:text-amber-700" aria-hidden>+</span>
          </summary>
          <p className="mt-2 whitespace-pre-line text-sm text-muted">{f.answer}</p>
        </details>
      ))}
    </div>
  );
}
