import { Bus, Train } from "lucide-react";
import { useAsync, useLiveRefresh } from "@/hooks/useAsync";
import { publicApi } from "@/services/api";
import { tr, useLang } from "@/i18n";

interface ActivityItem { mode: "train" | "bus"; from: string; to: string; service: string; travellers: number; at: number }
interface LiveActivityData { today: { bookings: number; travellers: number }; recent: ActivityItem[] }

const ago = (at: number) => {
  const m = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (m < 1) return tr("just now");
  if (m < 60) return tr("{0} min ago", m);
  const h = Math.round(m / 60);
  return tr("{0} hr ago", h);
};

/** Real, anonymous booking activity (route, service, travellers). Hidden until there is some. */
export function LiveActivity() {
  useLang();
  const { data, refresh } = useAsync(() => publicApi<LiveActivityData>("liveActivity"), []);
  useLiveRefresh(refresh, 120_000);
  if (!data || (data.today.bookings === 0 && data.recent.length === 0)) return null;
  return (
    <section className="container-page mt-8" aria-label={tr("Live bookings")}>
      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-navy-900">
            {tr("{0}Live bookings", <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-green-500 opacity-60" /><span className="relative inline-flex size-2 rounded-full bg-green-600" /></span>)}
          </p>
          {data.today.bookings > 0 && (
            <p className="text-sm text-muted">
              {tr("{0} bookings · {1} travellers today", <b className="text-navy-900">{data.today.bookings.toLocaleString("en-IN")}</b>, <b className="text-navy-900">{data.today.travellers.toLocaleString("en-IN")}</b>)}
            </p>
          )}
        </div>
        {data.recent.length > 0 && (
          <ul className="divide-y divide-line">
            {data.recent.slice(0, 5).map((a) => (
              <li key={`${a.at}-${a.service}`} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                {a.mode === "train" ? <Train className="size-4 shrink-0 text-royal-600" /> : <Bus className="size-4 shrink-0 text-royal-600" />}
                <span className="min-w-0 flex-1 truncate">
                  {tr("{0} {1} booked {2} {3}", <b>{a.travellers}</b>, a.travellers > 1 ? tr("travellers") : tr("traveller"), <b>{a.from} → {a.to}</b>, <span className="text-muted">· {a.service}</span>)}
                </span>
                <span className="shrink-0 text-xs text-muted">{ago(a.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
