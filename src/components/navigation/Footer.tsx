import { Link } from "react-router";
import { Mail, MapPin, Phone } from "lucide-react";
import { Logo } from "@/components/common/Logo";
import { useAsync } from "@/hooks/useAsync";
import { DEFAULT_CONTACT, getPublicSettings } from "@/services/content";

export function Footer() {
  const { data: settings } = useAsync(getPublicSettings, []);
  const contact = settings?.contact;
  return (
    <footer className="mt-16 bg-navy-900 text-white/80 no-print">
      <div className="container-page grid gap-10 py-12 md:grid-cols-4">
        <div className="md:col-span-1">
          <Logo light />
          <p className="mt-4 text-sm leading-relaxed text-white/70">
            One place to discover, compare and book train and bus journeys across India.
          </p>
          <p className="mt-3 inline-block rounded-md bg-sun-500/15 px-2 py-1 text-xs font-medium text-sun-400">
            Surya Travels runs its own trains and buses. Tickets are Surya tickets, not Indian Railways e-tickets.
          </p>
        </div>
        <FooterCol title="Book">
          <Link to="/trains">Train tickets</Link>
          <Link to="/buses">Bus tickets</Link>
          <Link to="/pnr-status">Booking status</Link>
          <Link to="/account/bookings">My bookings</Link>
        </FooterCol>
        <FooterCol title="Policies">
          <Link to="/policies/terms">Terms & conditions</Link>
          <Link to="/policies/cancellation">Cancellation & refunds</Link>
          <Link to="/policies/privacy">Privacy policy</Link>
          <Link to="/help">Help & FAQs</Link>
        </FooterCol>
        <div>
          <h3 className="text-sm font-semibold text-white">Contact</h3>
          <ul className="mt-3 space-y-2 text-sm">
            <li className="flex gap-2"><Mail className="mt-0.5 size-4 shrink-0" aria-hidden />{contact?.email || DEFAULT_CONTACT.email}</li>
            <li className="flex gap-2"><Phone className="mt-0.5 size-4 shrink-0" aria-hidden />{contact?.phone || DEFAULT_CONTACT.phone}</li>
            <li className="flex gap-2"><MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />{contact?.address || DEFAULT_CONTACT.address}</li>
          </ul>
        </div>
      </div>
      <div className="border-t border-white/10">
        <div className="container-page flex flex-col gap-2 py-5 text-xs text-white/60 sm:flex-row sm:justify-between">
          <p>© {new Date().getFullYear()} Surya Travels. All prices in INR (₹). Times in IST.</p>
          <p>Surya Travels is not affiliated with Indian Railways or IRCTC.</p>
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
