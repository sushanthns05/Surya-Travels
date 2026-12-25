import type { ReactNode } from "react";
import { Link } from "react-router";
import { ArrowRight, Bus, Eye, HeartHandshake, Languages, Plane, Radio, Target, TrainFront } from "lucide-react";
import founder from "@/assets/founder.jpg";
import { useAsync } from "@/hooks/useAsync";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { DEFAULT_CONTACT, getPublicSettings } from "@/services/content";
import { mark, say, tr, useLang } from "@/i18n";

const STORY = [
  { when: mark("2018"), title: mark("The idea"), text: mark("Surya Travels was planned as one company that runs its own trains, buses and flights.") },
  { when: mark("2019"), title: mark("Approved and founded"), text: mark("The plan was approved, and Surya Travels was founded.") },
  { when: mark("2019 to 2025"), title: mark("Building"), text: mark("Railway tracks, bus stations and airports were built, along with the trains, buses and aircraft.") },
  { when: mark("Up to 15 November 2026"), title: mark("Planning and testing"), text: mark("Routes were planned and the services were tested before the launch.") },
  { when: mark("19 December 2026"), title: mark("Launch"), text: mark("Surya Travels was launched and began running.") },
];

/** Names are shown as written, in every language. */
const TEAM = [
  { name: "Vikas D K", initials: "VD", role: mark("Vice Chairman, Surya Group") },
  { name: "Yashas Gowda H R", initials: "YG", role: mark("President, Surya Travels") },
  { name: "Yashwanth S B", initials: "YS", role: mark("Vice President, Surya Travels") },
];

export default function AboutPage() {
  useLang();
  useDocumentTitle(tr("About Surya Travels"));
  const { data: settings } = useAsync(getPublicSettings, []);
  const contact = settings?.contact ?? DEFAULT_CONTACT;
  return (
    <div>
      <section className="bg-navy-900 text-white">
        <div className="container-page py-12 sm:py-16">
          <p className="text-sm font-semibold text-sun-400">{tr("Your Journey. Our Responsibility.")}</p>
          <h1 className="mt-2 text-3xl font-extrabold text-white sm:text-5xl">{tr("About Surya Travels")}</h1>
          <p className="mt-4 max-w-2xl text-white/80 sm:text-lg">{tr("Surya Travels runs its own trains, buses and flights, and is part of the Surya Group of Industries. You book, travel and get help in one place.")}</p>
        </div>
      </section>

      <div className="container-page space-y-14 py-10 sm:py-14">
        <section className="grid gap-4 md:grid-cols-2" aria-label={tr("Vision and mission")}>
          <Statement icon={<Eye />} title={tr("Our vision")}>{tr("To connect every part of India, and India with the world, through journeys that are comfortable, affordable and on time.")}</Statement>
          <Statement icon={<Target />} title={tr("Our mission")}>{tr("To run our own trains, buses and flights with honest prices, clear information and live tracking, and to put things right quickly when plans change.")}</Statement>
        </section>

        <section aria-labelledby="story">
          <h2 id="story" className="text-2xl font-bold">{tr("Our story")}</h2>
          <ol className="mt-6 border-l-2 border-line">
            {STORY.map((s, i) => (
              <li key={s.when} className="relative pb-7 pl-6 last:pb-0">
                <span className={`absolute -left-[9px] top-1 size-4 rounded-full border-4 border-white ${i === STORY.length - 1 ? "bg-sun-500" : "bg-navy-900"}`} aria-hidden />
                <p className="text-sm font-semibold text-royal-700">{say(s.when)}</p>
                <h3 className="mt-0.5 font-bold">{say(s.title)}</h3>
                <p className="mt-1 max-w-2xl text-sm text-muted">{say(s.text)}</p>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="leaders">
          <h2 id="leaders" className="text-2xl font-bold">{tr("Our leadership")}</h2>
          <div className="mt-6 grid gap-4 lg:grid-cols-[1.1fr_1fr]">
            <figure className="card flex flex-col items-center gap-5 p-6 text-center sm:flex-row sm:text-left">
              <img src={founder} alt={tr("Photo of {0}", "Sushanth N S")} width={413} height={531} className="h-52 w-40 shrink-0 rounded-xl object-cover object-top" />
              <figcaption>
                <p className="text-xl font-bold">Sushanth N S</p>
                <p className="mt-1 font-semibold text-royal-700">{tr("Founder and CEO, Surya Group of Industries")}</p>
              </figcaption>
            </figure>
            <ul className="grid gap-4">
              {TEAM.map((p) => (
                <li key={p.name} className="card flex items-center gap-4 p-4">
                  <span className="grid size-12 shrink-0 place-items-center rounded-full bg-navy-900 font-bold text-white" aria-hidden>{p.initials}</span>
                  <div><p className="font-bold">{p.name}</p><p className="text-sm text-muted">{say(p.role)}</p></div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section aria-labelledby="offer">
          <h2 id="offer" className="text-2xl font-bold">{tr("What we run")}</h2>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Offer icon={<TrainFront />} title={tr("Trains")} to="/trains">{tr("978 routes across India with a daily train each way, and a train every 2 hours on six busy routes.")}</Offer>
            <Offer icon={<Bus />} title={tr("Buses")} to="/buses">{tr("AC, non-AC, sleeper and seater buses. You choose your exact seat.")}</Offer>
            <Offer icon={<Plane />} title={tr("Flights")} to="/flights">{tr("Surya's own flights in India and abroad, from 25 December 2026.")}</Offer>
            <Offer icon={<Radio />} title={tr("Live Tracking")} to="/tracking">{tr("See where your train or bus is, when it arrives and why it is late.")}</Offer>
            <Offer icon={<Languages />} title={tr("Your language")}>{tr("The website works in English, Hindi and Kannada.")}</Offer>
            <Offer icon={<HeartHandshake />} title={tr("Help day and night")} to="/help">{tr("Our support team answers 24×7 by phone and email.")}</Offer>
          </ul>
        </section>

        <section className="card grid gap-6 p-6 sm:p-8 md:grid-cols-2" aria-labelledby="commitment">
          <div>
            <h2 id="commitment" className="text-xl font-bold">{tr("Our commitment")}</h2>
            <p className="mt-2 text-sm text-muted">{tr("We want travel to be convenient, accessible and dependable. We keep improving how you book, the quality of our service, passenger support and our technology.")}</p>
          </div>
          <div>
            <h2 className="text-xl font-bold">{tr("Company details")}</h2>
            <dl className="mt-3 divide-y divide-line text-sm">
              <Detail label={tr("Business name")}>Surya Travels</Detail>
              <Detail label={tr("Founded")}>2019</Detail>
              <Detail label={tr("Registered office")}>{tr("Kalyan Nagar, Bengaluru, Karnataka")}</Detail>
              <Detail label={tr("Website")}><a className="text-royal-700 hover:underline" href="https://suryatravels.web.app">suryatravels.web.app</a></Detail>
              <Detail label={tr("Customer support")}><a className="text-royal-700 hover:underline" href={`tel:${contact.phone.replace(/\s/g, "")}`}>{contact.phone}</a></Detail>
              <Detail label={tr("Email")}><a className="break-all text-royal-700 hover:underline" href={`mailto:${contact.email}`}>{contact.email}</a></Detail>
            </dl>
          </div>
        </section>
      </div>
    </div>
  );
}

function Statement({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="card p-6 sm:p-8 [&>svg]:size-8 [&>svg]:text-sun-500">
      {icon}
      <h2 className="mt-3 text-xl font-bold">{title}</h2>
      <p className="mt-2 text-muted">{children}</p>
    </div>
  );
}

function Offer({ icon, title, to, children }: { icon: ReactNode; title: string; to?: string; children: ReactNode }) {
  const body = (
    <>
      <span className="[&>svg]:size-6 [&>svg]:text-royal-700">{icon}</span>
      <h3 className="mt-3 flex items-center gap-1 font-bold">{title}{to && <ArrowRight className="size-4 text-muted" aria-hidden />}</h3>
      <p className="mt-1 text-sm text-muted">{children}</p>
    </>
  );
  return <li>{to ? <Link to={to} className="card block h-full p-5 hover:border-royal-700">{body}</Link> : <div className="card h-full p-5">{body}</div>}</li>;
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 text-right font-medium">{children}</dd>
    </div>
  );
}
