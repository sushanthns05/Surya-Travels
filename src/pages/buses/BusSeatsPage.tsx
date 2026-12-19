import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { ArrowLeft, ArrowRight, Bus, RefreshCw } from "lucide-react";
import { Alert, Badge, Button, DemoBadge, EmptyState, Money, Spinner } from "@/components/common/ui";
import { SeatMap, type DeckView, type SeatView } from "@/components/seats/SeatMap";
import { SEAT_TYPE_LABEL } from "@/components/buses/BusCard";
import { useAsync } from "@/hooks/useAsync";
import { useAuth } from "@/contexts/AuthContext";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { ApiError, customerApi, errorMessage, publicApi } from "@/services/api";
import { blankPassenger } from "@/components/booking/PassengerForm";
import { loadDraft, newIdempotencyKey, saveDraft, type BusDraft } from "@/utils/draft";
import { formatDateIST, formatDuration, getCity, isValidDateString, type BusPoint } from "@shared";

interface SeatMapResponse {
  bus: { id: string; operatorName: string; fleetNo: string; name: string; acType: string; seatType: string; fromCityId: string; toCityId: string; departureTime: string; durationMin: number; boardingPoints: BusPoint[]; droppingPoints: BusPoint[]; amenities: string[]; isDemo: boolean };
  date: string;
  arrival: string;
  departureEpoch: number;
  layout: { key: string; name: string; decks: DeckView[] };
  seats: SeatView[];
  bookingOpen: boolean;
  myHold: { holdId: string; expiresAt: number; seatIds: string[] } | null;
}

const MAX_SEATS = 6;

export function BusSeatsPage() {
  const { busId = "" } = useParams();
  const [params] = useSearchParams();
  const date = params.get("date") ?? "";
  const navigate = useNavigate();
  const { user, initializing } = useAuth();
  const { data, loading, error, reload } = useAsync(
    () => (isValidDateString(date) ? publicApi<SeatMapResponse>("getBusSeatAvailability", { busId, date }) : Promise.reject(new Error("Invalid date"))),
    [busId, date, user?.uid, initializing],
  );
  useDocumentTitle(data ? `Select seats · ${data.bus.operatorName}` : "Select seats");

  const [selected, setSelected] = useState<string[]>([]);
  const [boarding, setBoarding] = useState("");
  const [dropping, setDropping] = useState("");
  const [msg, setMsg] = useState<{ kind: "error" | "warning"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!data) return;
    if (data.myHold && selected.length === 0) setSelected(data.myHold.seatIds);
    setBoarding((b) => b || data.bus.boardingPoints[0]?.id || "");
    setDropping((d) => d || data.bus.droppingPoints[data.bus.droppingPoints.length - 1]?.id || "");
    // Drop selections that are no longer available.
    setSelected((sel) => sel.filter((id) => ["AVAILABLE", "MINE"].includes(data.seats.find((s) => s.id === id)?.state ?? "")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const seatById = useMemo(() => new Map((data?.seats ?? []).map((s) => [s.id, s])), [data]);
  const total = selected.reduce((sum, id) => sum + (seatById.get(id)?.pricePaise ?? 0), 0);

  const toggle = (id: string) => {
    setMsg(null);
    setSelected((sel) => {
      if (sel.includes(id)) return sel.filter((x) => x !== id);
      if (sel.length >= MAX_SEATS) {
        setMsg({ kind: "warning", text: `You can select up to ${MAX_SEATS} seats in one booking.` });
        return sel;
      }
      return [...sel, id];
    });
  };

  const proceed = async () => {
    if (!data) return;
    if (!selected.length) return setMsg({ kind: "warning", text: "Select at least one seat to continue." });
    if (!boarding || !dropping) return setMsg({ kind: "warning", text: "Choose your boarding and dropping points." });
    if (!user) {
      navigate("/login", { state: { from: { pathname: `/buses/${busId}/seats`, search: `?date=${date}` }, reason: "Sign in to hold your seats." } });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const hold = await customerApi<{ holdId: string; expiresAt: number; seatIds: string[] }>("holdBusSeats", { busId, date, seatIds: selected });
      const prev = loadDraft("bus");
      const draft: BusDraft = {
        mode: "bus",
        busId,
        busName: data.bus.name,
        operatorName: data.bus.operatorName,
        fromCityId: data.bus.fromCityId,
        toCityId: data.bus.toCityId,
        date,
        departure: data.bus.departureTime,
        arrival: data.arrival,
        durationMin: data.bus.durationMin,
        holdId: hold.holdId,
        holdExpiresAt: hold.expiresAt,
        seats: selected.map((id) => ({ id, pricePaise: seatById.get(id)!.pricePaise, ladies: seatById.get(id)!.ladies })),
        boarding: data.bus.boardingPoints.find((b) => b.id === boarding)!,
        dropping: data.bus.droppingPoints.find((d) => d.id === dropping)!,
        passengers: selected.map((id) => {
          const p = prev?.passengers.find((x) => x.seatId === id);
          const base = p ?? blankPassenger(id);
          return { ...base, seatId: id, gender: seatById.get(id)!.ladies ? "F" : base.gender };
        }) as BusDraft["passengers"],
        contact: prev?.contact ?? { phone: "", email: user.email ?? "" },
        idempotencyKey: newIdempotencyKey(),
        isDemo: data.bus.isDemo,
      };
      saveDraft(draft);
      navigate("/checkout/bus");
    } catch (e) {
      setMsg({ kind: "error", text: errorMessage(e) });
      if (e instanceof ApiError && (e.code === "aborted" || e.code === "failed-precondition")) await reload();
    } finally {
      setBusy(false);
    }
  };

  if (loading && !data) return <Spinner label="Loading seat layout" className="py-24" />;
  if (error || !data)
    return (
      <div className="container-page py-10">
        <EmptyState icon={<Bus className="size-6" />} title="We couldn't load this bus">{error}</EmptyState>
      </div>
    );

  const { bus } = data;
  return (
    <div className="container-page py-6">
      <button onClick={() => navigate(-1)} className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-muted hover:text-ink"><ArrowLeft className="size-4" /> Back to buses</button>
      <div className="card mb-6 flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
        <div>
          <div className="flex flex-wrap items-center gap-2"><h1 className="text-lg font-bold">{bus.operatorName}</h1>{bus.isDemo && <DemoBadge label="Demo bus" />}</div>
          <p className="text-sm text-muted">{bus.name} · {SEAT_TYPE_LABEL[bus.seatType]} · {bus.fleetNo}</p>
        </div>
        <div className="text-sm">
          <p className="font-semibold">{getCity(bus.fromCityId)?.name} {bus.departureTime} → {getCity(bus.toCityId)?.name} {data.arrival}</p>
          <p className="text-muted">{formatDateIST(date)} · {formatDuration(bus.durationMin)}</p>
        </div>
      </div>

      {!data.bookingOpen && <Alert kind="warning" className="mb-4">Bookings are closed for this trip.</Alert>}
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <section className="card p-4 sm:p-5" aria-labelledby="seat-h">
          <div className="mb-4 flex items-center justify-between">
            <h2 id="seat-h" className="font-semibold">Select your seats <span className="font-normal text-muted">({data.layout.name})</span></h2>
            <Button variant="ghost" size="sm" onClick={() => void reload()} loading={loading} icon={<RefreshCw className="size-4" />}>Refresh</Button>
          </div>
          <div className="overflow-x-auto pb-2">
            <SeatMap decks={data.layout.decks} seats={data.seats} selected={selected} onToggle={toggle} disabled={!data.bookingOpen} />
          </div>
          <p className="mt-3 text-center text-xs text-muted">Seats are held for 10 minutes once you continue. Unpaid holds are released automatically.</p>
        </section>

        <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          <div className="card p-5">
            <h2 className="font-semibold">Boarding & dropping</h2>
            <div className="mt-3 space-y-3">
              <PointSelect id="boarding" label="Boarding point" points={bus.boardingPoints} value={boarding} onChange={setBoarding} />
              <PointSelect id="dropping" label="Dropping point" points={bus.droppingPoints} value={dropping} onChange={setDropping} />
            </div>
          </div>
          <div className="card p-5">
            <h2 className="font-semibold">Your selection</h2>
            {selected.length ? (
              <ul className="mt-3 space-y-1.5 text-sm">
                {selected.map((id) => {
                  const s = seatById.get(id)!;
                  return (
                    <li key={id} className="flex items-center justify-between">
                      <span>Seat <b>{s.label}</b> <span className="text-xs text-muted">({s.deck}, {s.kind})</span> {s.ladies && <Badge tone="red" className="ml-1">Ladies</Badge>}</span>
                      <Money paise={s.pricePaise} />
                    </li>
                  );
                })}
                <li className="flex justify-between border-t border-line pt-2 text-base font-semibold"><span>Base fare</span><Money paise={total} /></li>
              </ul>
            ) : (
              <p className="mt-2 text-sm text-muted">No seats selected yet. Tap an available seat on the map.</p>
            )}
            {msg && <Alert kind={msg.kind} className="mt-3">{msg.text}</Alert>}
            <Button block size="lg" className="mt-4" onClick={proceed} loading={busy} disabled={!data.bookingOpen || !selected.length} icon={<ArrowRight className="size-4" />}>
              Continue to passenger details
            </Button>
          </div>
        </aside>
      </div>
      {selected.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white p-3 shadow-[0_-4px_16px_rgba(16,24,40,0.08)] lg:hidden no-print">
          <div className="flex items-center justify-between gap-3">
            <div className="text-sm"><b>{selected.length}</b> seat{selected.length > 1 ? "s" : ""} · <Money paise={total} className="font-semibold" /></div>
            <Button onClick={proceed} loading={busy} disabled={!data.bookingOpen}>Continue</Button>
          </div>
        </div>
      )}
    </div>
  );
}

function PointSelect({ id, label, points, value, onChange }: { id: string; label: string; points: BusPoint[]; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        {points.map((p) => <option key={p.id} value={p.id}>{p.time}{p.dayOffset ? ` (+${p.dayOffset}d)` : ""} · {p.name}</option>)}
      </select>
    </div>
  );
}
