import { Link } from "react-router";
import { ArrowRight, CalendarCheck, Megaphone, RefreshCw, TicketCheck, TrainFront } from "lucide-react";
import type { ReactNode } from "react";
import { tr, useLang } from "@/i18n";
import { todayIST } from "@shared";

/** The announcement comes down by itself after this day. */
const LAST_DAY = "2027-01-15";

/** The big announcement of the train list that starts on 26 December 2026. */
export function NewTimetableBanner() {
  useLang();
  if (todayIST() > LAST_DAY) return null;
  return (
    <section className="bg-sun-400 text-navy-900" aria-labelledby="new-timetable">
      <div className="container-page py-7 sm:py-9">
        <p className="inline-flex items-center gap-2 rounded-full bg-navy-900 px-3 py-1 text-xs font-semibold text-white">
          <Megaphone className="size-3.5" aria-hidden /> {tr("Announcement")}
        </p>
        <h2 id="new-timetable" className="mt-3 text-3xl font-extrabold leading-tight sm:text-5xl">{tr("New train timetable from 26 December 2026")}</h2>
        <ul className="mt-5 grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
          <Fact icon={<CalendarCheck />} title={tr("One train a day each way")}>{tr("On 978 routes across India, each at its own fixed time.")}</Fact>
          <Fact icon={<RefreshCw />} title={tr("Every 2 hours on busy routes")}>{tr("Bengaluru to Mysuru, Shivamogga and Chennai, Mumbai to Pune, and Delhi to Agra and Chandigarh.")}</Fact>
          <Fact icon={<TrainFront />} title={tr("New train numbers")}>{tr("The earlier trains stop running, so check your train's new number and time.")}</Fact>
          <Fact icon={<TicketCheck />} title={tr("Already booked?")}>{tr("Your ticket moves to the nearest new train and we email you the details. If it doesn't suit you, cancel before it leaves for a full refund.")}</Fact>
        </ul>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link to="/trains" className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-5 py-2.5 font-semibold text-white hover:bg-navy-800">{tr("Find your train")} <ArrowRight className="size-4" aria-hidden /></Link>
          <Link to="/account/bookings" className="inline-flex items-center gap-2 rounded-lg border-2 border-navy-900 px-5 py-2 font-semibold hover:bg-navy-900/10">{tr("See my booking")}</Link>
        </div>
      </div>
    </section>
  );
}

function Fact({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3 [&>svg]:mt-0.5 [&>svg]:size-6 [&>svg]:shrink-0">
      {icon}
      <div>
        <h3 className="font-bold">{title}</h3>
        <p className="mt-0.5 text-sm">{children}</p>
      </div>
    </li>
  );
}
