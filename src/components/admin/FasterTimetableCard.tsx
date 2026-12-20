import { useCallback, useEffect, useState } from "react";
import { Gauge } from "lucide-react";
import { Alert, Badge, Button, Spinner } from "@/components/common/ui";
import { adminApi, errorMessage } from "@/services/api";
import { formatDateIST } from "@shared";
import { useAuth } from "@/contexts/AuthContext";

interface Times {
  journeyDate: string;
  departure: string;
  arrival: string;
}
interface Affected {
  bookingId: string;
  reference: string;
  status: string;
  trainNumber: string;
  trainName: string;
  from: string;
  to: string;
  passengers: number;
  old: Times;
  next: Times;
}
interface State {
  retimeFrom: string | null;
  plannedFrom: string;
  affected: Affected[];
}

/**
 * Admin → Trains: the faster Express timetable (Express, Superfast and Night Express trains timed to line
 * speed plus 5–10 minutes a section). Shows the booked journeys whose times move before it is switched.
 */
export function FasterTimetableCard() {
  const { role } = useAuth();
  const isSuper = role === "super_admin";
  const [s, setS] = useState<State | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState(true);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(async () => {
    setErr(null);
    try {
      setS(await adminApi<State>("getExpressRetime", {}));
    } catch (e) {
      setErr(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const on = !!s?.retimeFrom;
  const flip = async () => {
    if (!s) return;
    const n = s.affected.length;
    const what = on ? "Switch back to the old timetable" : `Switch on the faster Express timetable from ${formatDateIST(s.plannedFrom)}`;
    if (!window.confirm(`${what}?\n\n${n} booked ${n === 1 ? "journey moves" : "journeys move"} to the new times (same coach and berth).`)) return;
    setBusy(true);
    setDone(null);
    try {
      const r = await adminApi<{ moved: number; emailed: number }>("setExpressRetime", { enabled: !on, emailPassengers: email });
      setDone(`${on ? "Old timetable restored" : "Faster timetable is on"}. ${r.moved} booking${r.moved === 1 ? "" : "s"} moved to new times${email ? `, ${r.emailed} updated ticket${r.emailed === 1 ? "" : "s"} emailed` : ""}.`);
      await load();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line p-4">
        <div className="flex gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-royal-50 text-royal-700">
            <Gauge className="size-5" />
          </span>
          <div>
            <h2 className="flex flex-wrap items-center gap-2 font-semibold">
              Faster Express timetable
              {s && (on ? <Badge tone="green">On from {formatDateIST(s.retimeFrom!)}</Badge> : <Badge tone="neutral">Off</Badge>)}
            </h2>
            <p className="mt-0.5 max-w-2xl text-sm text-muted">
              Express, Superfast and Night Express trains timed to line speed (175+ km/h) with 5–10 minutes of margin per section. Departures from the
              first station and halt lengths stay the same, so trains reach every later station earlier. Trips starting before{" "}
              {s ? formatDateIST(s.plannedFrom) : "the start date"} keep today's timetable.
            </p>
          </div>
        </div>
        {s && isSuper && (
          <div className="flex flex-col items-end gap-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} /> Email passengers their updated ticket
            </label>
            <Button variant={on ? "secondary" : "primary"} loading={busy} onClick={flip}>
              {on ? "Switch back to old timetable" : `Switch on from ${formatDateIST(s.plannedFrom)}`}
            </Button>
          </div>
        )}
      </div>
      <div className="space-y-3 p-4">
        {err && <Alert kind="error">{err}</Alert>}
        {done && <Alert kind="success">{done}</Alert>}
        {!s && !err && <Spinner />}
        {s && !isSuper && <p className="text-sm text-muted">Only a Super Admin can switch timetables.</p>}
        {s && (
          <>
            <p className="text-sm font-medium">
              {s.affected.length === 0
                ? `No booked journeys change ${on ? "if you switch back" : "when this is switched on"}.`
                : `${s.affected.length} booked ${s.affected.length === 1 ? "journey changes" : "journeys change"} ${on ? "if you switch back" : "when this is switched on"}:`}
            </p>
            {s.affected.length > 0 && (
              <div className="max-h-80 overflow-auto rounded-lg border border-line">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-canvas text-left text-xs uppercase text-muted">
                    <tr>
                      <th className="p-2">Ticket</th>
                      <th className="p-2">Train</th>
                      <th className="p-2">Journey</th>
                      <th className="p-2">Departs</th>
                      <th className="p-2">Arrives</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.affected.map((a) => (
                      <tr key={a.bookingId} className="border-t border-line">
                        <td className="p-2 font-mono text-xs">
                          {a.reference}
                          <div className="font-sans text-muted">
                            {a.passengers} pax · {a.status === "CONFIRMED" ? "confirmed" : "awaiting payment"}
                          </div>
                        </td>
                        <td className="p-2">
                          {a.trainNumber} <span className="text-muted">{a.trainName}</span>
                        </td>
                        <td className="p-2">
                          {a.from} → {a.to}
                        </td>
                        <td className="p-2 whitespace-nowrap">
                          <span className="text-muted line-through">
                            {a.old.departure}
                            {a.old.journeyDate !== a.next.journeyDate && ` ${formatDateIST(a.old.journeyDate)}`}
                          </span>{" "}
                          <b>{a.next.departure}</b> {formatDateIST(a.next.journeyDate)}
                        </td>
                        <td className="p-2 whitespace-nowrap">
                          <span className="text-muted line-through">{a.old.arrival}</span> <b>{a.next.arrival}</b>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
