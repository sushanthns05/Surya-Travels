import { Link } from "react-router";
import { Mail, MapPin, Phone } from "lucide-react";
import { Logo } from "@/components/common/Logo";
import { AppVersionButton } from "@/components/update/UpdateNotice";
import { useAsync } from "@/hooks/useAsync";
import { DEFAULT_CONTACT, getPublicSettings } from "@/services/content";
import { tr, useLang } from "@/i18n";

export function Footer() {
  useLang();
  const { data: settings } = useAsync(getPublicSettings, []);
  const contact = settings?.contact;
  return (
    <footer className="mt-16 text-white/80 no-print">
      <FooterSkyline />
      <div className="bg-navy-900">
      <div className="container-page grid grid-cols-2 gap-x-6 gap-y-10 py-12 lg:grid-cols-4">
        <div className="col-span-2 sm:col-span-1">
          <Logo light />
          <p className="mt-4 text-sm leading-relaxed text-white/70">
            {tr("One place to discover, compare and book train, bus and flight journeys.")}
          </p>
          <p className="mt-3 inline-block rounded-md bg-sun-500/15 px-2 py-1 text-xs font-medium text-sun-400">
            {tr("Surya Travels runs its own trains, buses and flights. Tickets are Surya tickets, not Indian Railways e-tickets.")}
          </p>
        </div>
        <FooterCol title={tr("Book")}>
          <Link to="/trains">{tr("Train tickets")}</Link>
          <Link to="/buses">{tr("Bus tickets")}</Link>
          <Link to="/flights">{tr("Flights")}</Link>
          <Link to="/pnr-status">{tr("Booking status")}</Link>
          <Link to="/vacant-berths">{tr("Vacant berths")}</Link>
          <Link to="/account/bookings">{tr("My bookings")}</Link>
        </FooterCol>
        <FooterCol title={tr("Company")}>
          <Link to="/about">{tr("About Surya Travels")}</Link>
          <Link to="/policies/terms">{tr("Terms & conditions")}</Link>
          <Link to="/policies/cancellation">{tr("Cancellation & refunds")}</Link>
          <Link to="/policies/privacy">{tr("Privacy policy")}</Link>
          <Link to="/help">{tr("Help & FAQs")}</Link>
          <AppVersionButton className="text-left hover:text-white" />
        </FooterCol>
        <div className="col-span-2 min-w-0 sm:col-span-1">
          <h3 className="text-sm font-semibold text-white">{tr("Contact")}</h3>
          <ul className="mt-3 space-y-2 text-sm">
            <li className="flex gap-2"><Mail className="mt-0.5 size-4 shrink-0" aria-hidden />{contact?.email || DEFAULT_CONTACT.email}</li>
            <li className="flex gap-2"><Phone className="mt-0.5 size-4 shrink-0" aria-hidden />{contact?.phone || DEFAULT_CONTACT.phone}</li>
            <li className="flex gap-2"><MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />{contact?.address || DEFAULT_CONTACT.address}</li>
          </ul>
        </div>
      </div>
      <div className="border-t border-white/10">
        <div className="container-page flex flex-col gap-2 py-5 text-xs text-white/60 sm:flex-row sm:justify-between">
          <p>{tr("© {0} Surya Travels. All prices in INR (₹). Times in IST.", new Date().getFullYear())}</p>
          <p>{tr("Surya Travels is not affiliated with Indian Railways or IRCTC.")}</p>
        </div>
      </div>
      </div>
    </footer>
  );
}

function FooterCol({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-white">{title}</h3>
      <div className="mt-3 flex flex-col gap-2 text-sm [&>a:hover]:text-white">{children}</div>
    </div>
  );
}

/** A city skyline over rolling hills, in an amber dusk glow, leading into the navy footer. */
function FooterSkyline() {
  return (
    <svg className="-mb-px block h-16 w-full sm:h-24" viewBox="0 0 1440 120" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id="footer-dusk" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f59e0b" stopOpacity="0" />
          <stop offset="1" stopColor="#f59e0b" stopOpacity="0.18" />
        </linearGradient>
      </defs>
      <rect width="1440" height="120" fill="url(#footer-dusk)" />
      <path d="M0 86 L60 86 V62 H92 V86 H120 V48 H136 V40 H152 V86 H190 V70 H226 V86 H262 V54 H300 V86 H1140 V58 H1170 V44 H1186 V86 H1222 V66 H1262 V86 H1300 V50 H1336 V86 H1380 V70 H1440 V120 H0 Z" fill="#1c3a61" opacity="0.55" />
      <path d="M0 96 C180 70 360 66 540 84 S900 110 1080 88 S1320 70 1440 82 V120 H0 Z" fill="#26497a" opacity="0.55" />
      <path d="M0 104 C240 88 480 92 720 104 S1200 96 1440 100 V120 H0 Z" fill="#142b4a" />
    </svg>
  );
}
