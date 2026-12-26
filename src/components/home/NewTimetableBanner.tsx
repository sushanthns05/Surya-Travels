import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { ArrowRight, CalendarCheck, ChevronDown, Megaphone, RefreshCw, TicketCheck, TrainFront, X } from "lucide-react";
import { tr, useLang } from "@/i18n";
import { todayIST } from "@shared";

/** The announcement comes down by itself after this day. */
const LAST_DAY = "2027-01-15";

const KEY = "surya-timetable-2026-12-26";
const wasDismissed = () => {
  try { return localStorage.getItem(KEY) === "dismissed"; } catch { return false; }
};

/** The announcement of the train list that starts on 26 December 2026: one slim line, with the rest under "Details". */
export function NewTimetableBanner() {
  useLang();
  const [dismissed, setDismissed] = useState(wasDismissed);
  const [open, setOpen] = useState(false);
  if (dismissed || todayIST() > LAST_DAY) return null;
  const dismiss = () => {
    setDismissed(true);
    try { localStorage.setItem(KEY, "dismissed"); } catch { /* private windows may refuse: it then returns on the next visit */ }
  };
  return (
    <section className="bg-sun-400 text-navy-900" aria-labelledby="new-timetable">
      <div className="container-page">
        <div className="flex items-center gap-2 py-1.5 sm:gap-3">
          <Megaphone className="size-4 shrink-0" aria-hidden />
          <h2 id="new-timetable" className="min-w-0 flex-1 text-sm font-semibold leading-snug">{tr("New train timetable from 26 December 2026")}</h2>
          <button type="button" aria-expanded={open} aria-controls="new-timetable-details" onClick={() => setOpen(!open)} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg px-2 text-sm font-semibold underline-offset-2 hover:bg-navy-900/10 hover:underline">
            {tr("Details")} <ChevronDown className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
          </button>
          <button type="button" onClick={dismiss} aria-label={tr("Dismiss announcement")} className="grid size-9 shrink-0 place-items-center rounded-lg hover:bg-navy-900/10"><X className="size-4" aria-hidden /></button>
        </div>
        <div id="new-timetable-details" hidden={!open} className="pb-5 pt-2">
          <ul className="grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
            <Fact icon={<CalendarCheck />} title={tr("One train a day each way")}>{tr("On 978 routes across India, each at its own fixed time.")}</Fact>
            <Fact icon={<RefreshCw />} title={tr("Every 2 hours on busy routes")}>{tr("Bengaluru to Mysuru, Shivamogga and Chennai, Mumbai to Pune, and Delhi to Agra and Chandigarh.")}</Fact>
            <Fact icon={<TrainFront />} title={tr("New train numbers")}>{tr("The earlier trains stop running, so check your train's new number and time.")}</Fact>
            <Fact icon={<TicketCheck />} title={tr("Already booked?")}>{tr("Your ticket moves to the nearest new train and we email you the details. If it doesn't suit you, cancel before it leaves for a full refund.")}</Fact>
          </ul>
          <div className="mt-5 flex flex-wrap gap-3 text-sm">
            <Link to="/trains" className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-4 py-2 font-semibold text-white hover:bg-navy-800">{tr("Find your train")} <ArrowRight className="size-4" aria-hidden /></Link>
            <Link to="/account/bookings" className="inline-flex items-center gap-2 rounded-lg border-2 border-navy-900 px-4 py-1.5 font-semibold hover:bg-navy-900/10">{tr("See my booking")}</Link>
          </div>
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
