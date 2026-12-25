import type { ReactNode } from "react";
import { Link } from "react-router";
import { ArrowRight, Bus, Eye, HeartHandshake, Languages, Plane, Radio, Target, TrainFront } from "lucide-react";
import founder from "@/assets/founder.jpg";
import { useAsync } from "@/hooks/useAsync";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { Spinner } from "@/components/common/ui";
import { getAbout, initials, STANDARD_ABOUT, type AboutLeader } from "@/services/about";
import { DEFAULT_CONTACT, getPublicSettings } from "@/services/content";
import { say, tr, useLang } from "@/i18n";

export default function AboutPage() {
  useLang();
  useDocumentTitle(tr("About Surya Travels"));
  const { data: settings } = useAsync(getPublicSettings, []);
  const contact = settings?.contact ?? DEFAULT_CONTACT;
  const { data, loading } = useAsync(getAbout, []);
  // Waits for the saved text, so an old name never shows first. If it can't be read, the standard text is shown.
  if (loading) return <div className="py-24"><Spinner /></div>;
  const about = data ?? STANDARD_ABOUT;
  const [head, ...team] = about.leaders;
  return (
    <div>
      <section className="bg-navy-900 text-white">
        <div className="container-page py-12 sm:py-16">
          <p className="text-sm font-semibold text-sun-400">{say(about.tagline)}</p>
          <h1 className="mt-2 text-3xl font-extrabold text-white sm:text-5xl">{tr("About Surya Travels")}</h1>
          <p className="mt-4 max-w-2xl text-white/80 sm:text-lg">{say(about.intro)}</p>
        </div>
      </section>

      <div className="container-page space-y-14 py-10 sm:py-14">
        <section className="grid gap-4 md:grid-cols-2" aria-label={tr("Vision and mission")}>
          <Statement icon={<Eye />} title={tr("Our vision")}>{say(about.vision)}</Statement>
          <Statement icon={<Target />} title={tr("Our mission")}>{say(about.mission)}</Statement>
        </section>

        <section aria-labelledby="story">
          <h2 id="story" className="text-2xl font-bold">{tr("Our story")}</h2>
          <ol className="mt-6 border-l-2 border-line">
            {about.story.map((s, i) => (
              <li key={i} className="relative pb-7 pl-6 last:pb-0">
                <span className={`absolute -left-[9px] top-1 size-4 rounded-full border-4 border-white ${i === about.story.length - 1 ? "bg-sun-500" : "bg-navy-900"}`} aria-hidden />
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
              <Portrait leader={head!} large />
              <figcaption className="min-w-0">
                <p className="text-xl font-bold">{head!.name}</p>
                <p className="mt-1 font-semibold text-royal-700">{say(head!.role)}</p>
              </figcaption>
            </figure>
            {team.length > 0 && (
              <ul className="grid gap-4">
                {team.map((p, i) => (
                  <li key={i} className="card flex items-center gap-4 p-4">
                    <Portrait leader={p} />
                    <div className="min-w-0"><p className="font-bold">{p.name}</p><p className="text-sm text-muted">{say(p.role)}</p></div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <section aria-labelledby="offer">
          <h2 id="offer" className="text-2xl font-bold">{tr("What we run")}</h2>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Offer icon={<TrainFront />} title={tr("Trains")} to="/trains">{say(about.services.trains)}</Offer>
            <Offer icon={<Bus />} title={tr("Buses")} to="/buses">{say(about.services.buses)}</Offer>
            <Offer icon={<Plane />} title={tr("Flights")} to="/flights">{say(about.services.flights)}</Offer>
            <Offer icon={<Radio />} title={tr("Live Tracking")} to="/tracking">{say(about.services.tracking)}</Offer>
            <Offer icon={<Languages />} title={tr("Your language")}>{say(about.services.language)}</Offer>
            <Offer icon={<HeartHandshake />} title={tr("Help day and night")} to="/help">{say(about.services.help)}</Offer>
          </ul>
        </section>

        <section className="card grid gap-6 p-6 sm:p-8 md:grid-cols-2" aria-labelledby="commitment">
          <div>
            <h2 id="commitment" className="text-xl font-bold">{tr("Our commitment")}</h2>
            <p className="mt-2 text-sm text-muted">{say(about.commitment)}</p>
          </div>
          <div>
            <h2 className="text-xl font-bold">{tr("Company details")}</h2>
            <dl className="mt-3 divide-y divide-line text-sm">
              {about.company.map((c, i) => (
                <Detail key={i} label={say(c.label)}>{/^https:\/\/\S+$/.test(c.value) ? <a className="break-all text-royal-700 hover:underline" href={c.value}>{c.value.replace(/^https:\/\//, "")}</a> : say(c.value)}</Detail>
              ))}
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
      <dd className="min-w-0 break-words text-right font-medium">{children}</dd>
    </div>
  );
}

/** A leader's photo, or their initials when there is none. */
function Portrait({ leader, large }: { leader: AboutLeader; large?: boolean }) {
  const size = large ? "h-52 w-40 rounded-xl text-4xl" : leader.photo ? "h-20 w-16 rounded-lg" : "size-12 rounded-full";
  if (!leader.photo) return <span className={`grid shrink-0 place-items-center bg-navy-900 font-bold text-white ${size}`} aria-hidden>{initials(leader.name)}</span>;
  return <img src={leader.photo === "founder" ? founder : leader.photo} alt={tr("Photo of {0}", leader.name)} className={`shrink-0 object-cover object-top ${size}`} />;
}
