import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { getCity, getStation } from "@shared";
import { tr, useLang } from "@/i18n";

type Art = "palace" | "coast" | "minarets";

/** Real station codes (trains) and city ids (buses) from the shared data, so a chosen card searches as typed would. */
const ROUTES: { train: [string, string]; bus: [string, string]; art: Art; sky: string }[] = [
  { train: ["SBC", "MYS"], bus: ["bengaluru", "mysuru"], art: "palace", sky: "from-sun-400 via-dawn-500 to-dusk-700" },
  { train: ["SBC", "MAS"], bus: ["bengaluru", "chennai"], art: "coast", sky: "from-sun-400 via-sun-500 to-royal-600" },
  { train: ["SBC", "SC"], bus: ["bengaluru", "hyderabad"], art: "minarets", sky: "from-dawn-500 via-dusk-700 to-navy-900" },
];

/** Cards that fill in the search card's From and To. */
export function PopularRoutes({ mode, onPick }: { mode: "train" | "bus"; onPick: (from: string, to: string) => void }) {
  useLang();
  const [said, setSaid] = useState("");
  const name = (x: string) => (mode === "train" ? getStation(x)?.city : getCity(x)?.name) ?? x;
  return (
    <section aria-labelledby="popular-routes" className="mt-12">
      <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-700">
        <span className="h-1 w-6 rounded-full bg-linear-to-r from-sun-400 to-dawn-500" aria-hidden />
        {tr("Popular routes")}
      </p>
      <h2 id="popular-routes" className="mt-1 text-2xl font-bold">{tr("Start your journey from Bengaluru")}</h2>
      <p className="mt-1 text-sm text-muted">{tr("Choose a route to fill in From and To.")}</p>
      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {ROUTES.map((r) => {
          const [from, to] = mode === "train" ? r.train : r.bus;
          return (
            <button
              key={to}
              type="button"
              onClick={() => {
                onPick(from, to);
                setSaid(tr("{0} to {1} filled in. Choose a date and search.", name(from), name(to)));
              }}
              className="card card-lift group overflow-hidden rounded-2xl text-left hover:border-sun-500/60"
            >
              <span className={`relative block h-28 bg-linear-to-br ${r.sky}`} aria-hidden>
                <RouteArt art={r.art} />
              </span>
              <span className="flex items-center justify-between gap-3 p-4">
                <span className="min-w-0">
                  <span className="block truncate font-display font-semibold text-navy-900">{name(from)} → {name(to)}</span>
                  <span className="mt-0.5 block truncate text-xs text-muted">{mode === "train" ? `${from} → ${to}` : tr("AC & non-AC · sleeper & seater")}</span>
                </span>
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sun-50 text-sun-600 transition-colors group-hover:bg-sun-500 group-hover:text-navy-950">
                  <ArrowRight className="size-4" aria-hidden />
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="sr-only" aria-live="polite">{said}</p>
    </section>
  );
}

const INK = "#0c1a2e";

/** A small skyline for each destination, drawn in the same silhouette style as the hero. */
function RouteArt({ art }: { art: Art }) {
  return (
    <svg viewBox="0 0 320 112" preserveAspectRatio="xMidYMax slice" className="absolute inset-0 size-full">
      <circle cx="250" cy="70" r="26" fill="#fde68a" opacity="0.85" />
      <circle cx="250" cy="70" r="40" fill="#fde68a" opacity="0.2" />
      <path d="M0 92 C60 80 120 84 170 90 S270 96 320 86 V112 H0 Z" fill={INK} opacity="0.35" />
      <g fill={INK}>
        {art === "palace" && (
          <>
            <rect x="70" y="70" width="140" height="34" />
            <path d="M120 70 V56 Q140 30 160 56 V70 Z" />
            <rect x="138" y="28" width="4" height="10" />
            {[70, 206].map((x) => <g key={x}><rect x={x - 6} y="50" width="10" height="54" /><path d={`M${x - 8} 50 Q${x - 1} 36 ${x + 6} 50 Z`} /></g>)}
            {[90, 108, 172, 190].map((x) => <path key={x} d={`M${x - 6} 70 Q${x} 58 ${x + 6} 70 Z`} />)}
            {[84, 100, 116, 164, 180, 196].map((x) => <rect key={x} x={x} y="80" width="6" height="10" rx="3" fill="#fbbf24" opacity="0.9" />)}
          </>
        )}
        {art === "coast" && (
          <>
            <path d="M0 98 Q20 92 40 98 T80 98 T120 98 T160 98 T200 98 T240 98 T280 98 T320 98 V112 H0 Z" fill="#1d4ed8" opacity="0.55" />
            <path d="M92 104 L100 44 H116 L124 104 Z" />
            <rect x="96" y="34" width="24" height="10" />
            <path d="M94 34 L108 24 L122 34 Z" />
            <rect x="102" y="36" width="12" height="6" fill="#fbbf24" />
            <path d="M120 38 L190 26 L190 50 Z" fill="#fde68a" opacity="0.35" />
            {[180, 214, 244].map((x, i) => <rect key={x} x={x} y={74 - i * 8} width="22" height={30 + i * 8} />)}
          </>
        )}
        {art === "minarets" && (
          <>
            <rect x="96" y="62" width="92" height="42" />
            <path d="M118 104 V84 Q142 62 166 84 V104 Z" fill="#fbbf24" opacity="0.3" />
            {[96, 182].map((x) => (
              <g key={x}>
                <rect x={x - 4} y="30" width="10" height="74" />
                <path d={`M${x - 6} 30 Q${x + 1} 14 ${x + 8} 30 Z`} />
                <rect x={x - 6} y="46" width="14" height="3" />
              </g>
            ))}
            <path d="M128 62 Q142 46 156 62 Z" />
          </>
        )}
      </g>
    </svg>
  );
}
