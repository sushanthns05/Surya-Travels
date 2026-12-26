import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { Bus, MapPin, Navigation, Radio, Search, ShieldCheck, Train } from "lucide-react";
import { Button } from "@/components/common/ui";
import { useAuth } from "@/contexts/AuthContext";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useIsDriver } from "@/hooks/useIsDriver";
import { todayDateInput } from "@/services/tracking";
import { tr, useLang } from "@/i18n";

/** Trains to try, from the list that runs from 26 December 2026 (a test checks they are in it). */
export const SAMPLE_TRAINS = [
  { number: "14109", name: "Surya Eshwar Express" },
  { number: "14127", name: "Surya NS SuperFast Express" },
  { number: "14101", name: "Surya Akasha Express" },
];

export function TrackingHubPage() {
  useLang();
  useDocumentTitle(tr("Live Tracking — Trains & Buses"));
  const navigate = useNavigate();
  const { role } = useAuth();
  const isDriver = useIsDriver();
  const [trainQuery, setTrainQuery] = useState("");
  const [busQuery, setBusQuery] = useState("");

  const handleTrainGo = (e: React.FormEvent) => {
    e.preventDefault();
    const num = trainQuery.trim();
    if (/^\d{4,6}$/.test(num)) {
      navigate(`/tracking/trains/${encodeURIComponent(num)}`);
    } else {
      navigate(`/tracking/trains?q=${encodeURIComponent(num)}`);
    }
  };

  const handleBusGo = (e: React.FormEvent) => {
    e.preventDefault();
    navigate(`/tracking/buses?q=${encodeURIComponent(busQuery.trim())}`);
  };

  return (
    <div className="container-page py-8 lg:py-12">
      <div className="mx-auto max-w-4xl">
        <div className="mb-8 text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-navy-50 px-3 py-1 text-xs font-semibold text-navy-900">
            <Radio className="size-3.5 text-emerald-600" />{" "}{tr("Live Tracking Center")}
          </span>
          <h1 className="mt-3 text-3xl font-bold tracking-tight text-navy-900 sm:text-4xl">
            {tr("Where is my Train & Bus?")}
          </h1>
          <p className="mt-2 text-muted">
            {tr("Track live running status, route timelines, delays, and estimated arrivals.")}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="rounded-2xl border border-line bg-white p-6 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="grid size-11 place-items-center rounded-xl bg-navy-900 text-white">
                <Train className="size-5" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-navy-900">{tr("Live Train Tracking")}</h2>
                <p className="text-xs text-muted">{tr("Search by number, name, or station")}</p>
              </div>
            </div>
            <form onSubmit={handleTrainGo} className="mt-5 flex gap-2">
              <input
                aria-label={tr("Train number, name or station")}
                value={trainQuery}
                onChange={(e) => setTrainQuery(e.target.value)}
                placeholder={tr("e.g. 14109 or Karwar")}
                className="min-w-0 flex-1 rounded-lg border border-line px-3 py-2.5 text-sm outline-none focus:border-navy-900"
              />
              <Button type="submit">
                <Search className="mr-1.5 size-4" />{" "}{tr("Track")}
              </Button>
            </form>
            <div className="mt-4 flex flex-wrap gap-2 text-xs">
              {SAMPLE_TRAINS.map((t) => (
                <Link key={t.number} to={`/tracking/trains/${t.number}/${todayDateInput()}`} className="rounded-full bg-canvas px-3 py-1 font-medium text-navy-900 hover:bg-navy-50">
                  {t.number} {t.name}
                </Link>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-line bg-white p-6 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="grid size-11 place-items-center rounded-xl bg-emerald-600 text-white">
                <Bus className="size-5" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-navy-900">{tr("Live Bus Tracking")}</h2>
                <p className="text-xs text-muted">{tr("Search by fleet no, city, or booking ref")}</p>
              </div>
            </div>
            <form onSubmit={handleBusGo} className="mt-5 flex gap-2">
              <input
                aria-label={tr("Bus number, city or booking reference")}
                value={busQuery}
                onChange={(e) => setBusQuery(e.target.value)}
                placeholder={tr("e.g. KA-01 or Bengaluru")}
                className="min-w-0 flex-1 rounded-lg border border-line px-3 py-2.5 text-sm outline-none focus:border-emerald-600"
              />
              <Button type="submit">
                <MapPin className="mr-1.5 size-4" />{" "}{tr("Track")}
              </Button>
            </form>
            <div className="mt-4 flex flex-wrap gap-2 text-xs">
              <Link to={`/tracking/buses/st-bus-bengaluru-mysuru-0530/${todayDateInput()}`} className="rounded-full bg-canvas px-3 py-1 font-medium text-navy-900 hover:bg-navy-50">
                {tr("ST-B0001 (Bengaluru → Mysuru)")}
              </Link>
              <Link to="/bus-status" className="rounded-full bg-canvas px-3 py-1 font-medium text-navy-900 hover:bg-navy-50">
                {tr("Find your bus")}
              </Link>
            </div>
          </div>
        </div>

        {(isDriver || role) && <div className="mt-6 grid gap-4 sm:grid-cols-2">
          {isDriver && <Link to="/driver/tracking" className="flex items-center justify-between rounded-xl border border-line bg-white p-4 hover:border-navy-900">
            <div className="flex items-center gap-3">
              <Navigation className="size-5 text-navy-900" />
              <div>
                <p className="text-sm font-semibold text-navy-900">{tr("Driver GPS Portal")}</p>
                <p className="text-xs text-muted">{tr("Authorized drivers start & broadcast live trips")}</p>
              </div>
            </div>
            <span className="text-xs font-semibold text-navy-900">{tr("Open →")}</span>
          </Link>}
          {role && <Link to="/admin/live-tracking" className="flex items-center justify-between rounded-xl border border-line bg-white p-4 hover:border-navy-900">
            <div className="flex items-center gap-3">
              <ShieldCheck className="size-5 text-navy-900" />
              <div>
                <p className="text-sm font-semibold text-navy-900">{tr("Admin Fleet Dashboard")}</p>
                <p className="text-xs text-muted">{tr("Monitor active, delayed, stale & offline buses")}</p>
              </div>
            </div>
            <span className="text-xs font-semibold text-navy-900">{tr("Open →")}</span>
          </Link>}
        </div>}
      </div>
    </div>
  );
}

