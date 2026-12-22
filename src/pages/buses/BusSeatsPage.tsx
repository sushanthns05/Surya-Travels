import { useEffect, useMemo, useRef, useState } from "react";
import { clsx } from "clsx";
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
import { formatDateIST,getCity, isValidDateString, type BusPoint, type TatkalStatus } from "@shared";
import { useTatkalLive } from "@/services/tatkalLive";
import { TatkalPanel } from "@/components/booking/TatkalCountdown";
import { sayDuration, say, tr, useLang } from "@/i18n";

interface SeatMapResponse {
  bus: { id: string; operatorName: string; fleetNo: string; name: string; acType: string; seatType: string; fromCityId: string; toCityId: string; departureTime: string; durationMin: number; boardingPoints: BusPoint[]; droppingPoints: BusPoint[]; amenities: string[]; isDemo: boolean };
  date: string;
  arrival: string;
  departureEpoch: number;
  layout: { key: string; name: string; decks: DeckView[] };
  seats: SeatView[];
  bookingOpen: boolean;
  myHold: { holdId: string; expiresAt: number; seatIds: string[]; quota?: "TQ" } | null;
  tatkal: { status: TatkalStatus; opensAtEpoch: number; closesAtEpoch: number; total: number; free: number; held: number; chargePaise: number; maxSeats: number; holdMinutes: number; active: boolean } | null;
}

const MAX_SEATS = 6;

export function BusSeatsPage() {
  useLang();
  const { busId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const quota: "GN" | "TQ" = params.get("quota") === "TQ" ? "TQ" : "GN";
  const setQuota = (q: "GN" | "TQ") => setParams((p) => { if (q === "TQ") p.set("quota", "TQ"); else p.delete("quota"); return p; }, { replace: true });
  const [tqCount, setTqCount] = useState(1);
  const date = params.get("date") ?? "";
  // The towns searched for: the bus may start before the first and run on after the second.
  const fromCity = params.get("from");
  const toCity = params.get("to");
  const navigate = useNavigate();
  const { user, initializing } = useAuth();
  const { data, loading, error, reload } = useAsync(
    () => (isValidDateString(date) ? publicApi<SeatMapResponse>("getBusSeatAvailability", { busId, date, from: fromCity, to: toCity }) : Promise.reject(new Error("Invalid date"))),
    [busId, date, fromCity, toCity, user?.uid, initializing],
  );
  useDocumentTitle(data ? tr("Select seats · {0}", data.bus.operatorName) : tr("Select seats"));
  // Seats are taken by the second around Tatkal opening: follow this trip live (Socket.IO).
  const lastLive = useRef(0);
  useTatkalLive([{ mode: "bus", id: busId, date }], (e) => {
    if (e === "booking:updated" || Date.now() - lastLive.current < 1500) return;
    lastLive.current = Date.now();
    void reload();
  }, !!data?.tatkal);

  const [selected, setSelected] = useState<string[]>([]);
  const [boarding, setBoarding] = useState("");
  const [dropping, setDropping] = useState("");
  const [msg, setMsg] = useState<{ kind: "error" | "warning"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!data) return;
    if (data.myHold && !data.myHold.quota && selected.length === 0) setSelected(data.myHold.seatIds);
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
        setMsg({ kind: "warning", text: tr("You can select up to {0} seats in one booking.", MAX_SEATS) });
        return sel;
      }
      return [...sel, id];
    });
  };

  /** Builds the checkout draft from a hold the server granted. */
  const toCheckout = (hold: { holdId: string; expiresAt: number; seatIds: string[] }, tq: boolean) => {
    if (!data || !user) return;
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
      quota: tq ? "TQ" : "GN",
      tatkalChargePaise: tq ? data.tatkal?.chargePaise : undefined,
      seats: hold.seatIds.map((id) => ({ id, pricePaise: (seatById.get(id)?.pricePaise ?? 0) + (tq ? data.tatkal?.chargePaise ?? 0 : 0), ladies: !!seatById.get(id)?.ladies })),
      boarding: data.bus.boardingPoints.find((b) => b.id === boarding)!,
      dropping: data.bus.droppingPoints.find((d) => d.id === dropping)!,
      passengers: hold.seatIds.map((id) => {
        const p = prev?.passengers.find((x) => x.seatId === id);
        const base = p ?? blankPassenger(id);
        return { ...base, seatId: id, gender: seatById.get(id)?.ladies ? "F" : base.gender };
      }) as BusDraft["passengers"],
      contact: prev?.contact ?? { phone: "", email: user.email ?? "" },
      idempotencyKey: newIdempotencyKey(),
      isDemo: data.bus.isDemo,
    };
    saveDraft(draft);
    navigate("/checkout/bus");
  };

  /** Tatkal: the server picks the seats (together where it can) and holds them for the Tatkal payment time. */
  const reserveTatkal = async () => {
    if (!data) return;
    if (!boarding || !dropping) return setMsg({ kind: "warning", text: tr("Choose your boarding and dropping points.") });
    if (!user) {
      navigate("/login", { state: { from: { pathname: `/buses/${busId}/seats`, search: `?date=${date}&quota=TQ` }, reason: tr("Sign in to book Tatkal seats.") } });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const hold = await customerApi<{ holdId: string; expiresAt: number; seatIds: string[] }>("reserveBusTatkal", { busId, date, count: tqCount });
      toCheckout(hold, true);
    } catch (e) {
      setMsg({ kind: "error", text: errorMessage(e) });
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const proceed = async () => {
    if (!data) return;
    if (!selected.length) return setMsg({ kind: "warning", text: tr("Select at least one seat to continue.") });
    if (!boarding || !dropping) return setMsg({ kind: "warning", text: tr("Choose your boarding and dropping points.") });
    if (!user) {
      navigate("/login", { state: { from: { pathname: `/buses/${busId}/seats`, search: `?date=${date}` }, reason: tr("Sign in to hold your seats.") } });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const hold = await customerApi<{ holdId: string; expiresAt: number; seatIds: string[] }>("holdBusSeats", { busId, date, seatIds: selected });
      toCheckout({ ...hold, seatIds: selected }, false);
    } catch (e) {
      setMsg({ kind: "error", text: errorMessage(e) });
      if (e instanceof ApiError && (e.code === "aborted" || e.code === "failed-precondition")) await reload();
    } finally {
      setBusy(false);
    }
  };

  if (loading && !data) return <Spinner label={tr("Loading seat layout")} className="py-24" />;
  if (error || !data)
    return (
      <div className="container-page py-10">
        <EmptyState icon={<Bus className="size-6" />} title={tr("We couldn't load this bus")}>{error}</EmptyState>
      </div>
    );

  const { bus } = data;
  return (
    <div className="container-page py-6">
      <button onClick={() => navigate(-1)} className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-muted hover:text-ink"><ArrowLeft className="size-4" />{" "}{tr("Back to buses")}</button>
      <div className="card mb-6 flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
        <div>
          <div className="flex flex-wrap items-center gap-2"><h1 className="text-lg font-bold">{bus.operatorName}</h1>{bus.isDemo && <DemoBadge label={tr("Demo bus")} />}</div>
          <p className="text-sm text-muted">{bus.name} · {say(SEAT_TYPE_LABEL[bus.seatType] ?? "")} · {bus.fleetNo}</p>
        </div>
        <div className="text-sm">
          <p className="font-semibold">{getCity(bus.fromCityId)?.name} {bus.departureTime} → {getCity(bus.toCityId)?.name} {data.arrival}</p>
          <p className="text-muted">{formatDateIST(date)} · {sayDuration(bus.durationMin)}</p>
        </div>
      </div>

      {!data.bookingOpen && <Alert kind="warning" className="mb-4">{tr("Bookings are closed for this trip.")}</Alert>}
      {data.tatkal && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div role="radiogroup" aria-label={tr("Booking quota")} className="inline-flex rounded-lg border border-line bg-white p-1">
            {(["GN", "TQ"] as const).map((q) => (
              <button key={q} role="radio" aria-checked={quota === q} onClick={() => { setQuota(q); setMsg(null); }} className={clsx("rounded-md px-3 py-1 text-sm font-semibold", quota === q ? "bg-navy-900 text-white" : "text-muted hover:text-ink")}>
                {q === "GN" ? tr("General") : tr("Tatkal")}
              </button>
            ))}
          </div>
          {quota === "GN" && data.tatkal.active && <span className="text-xs text-muted">{tr("Seats marked TQ are kept for Tatkal until Tatkal closes.")}</span>}
        </div>
      )}
      {quota === "TQ" && data.tatkal && (
        <TatkalPanel
          className="mb-4"
          unit="seat"
          status={data.tatkal.status}
          opensAtEpoch={data.tatkal.opensAtEpoch}
          closesAtEpoch={data.tatkal.closesAtEpoch}
          free={data.tatkal.free}
          total={data.tatkal.total}
          chargePaise={data.tatkal.chargePaise}
          maxPassengers={data.tatkal.maxSeats}
          onOpen={() => void reload()}
        />
      )}
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <section className="card p-4 sm:p-5" aria-labelledby="seat-h">
          <div className="mb-4 flex items-center justify-between">
            <h2 id="seat-h" className="font-semibold">{tr("Select your seats {0}", <span className="font-normal text-muted">({data.layout.name})</span>)}</h2>
            <Button variant="ghost" size="sm" onClick={() => void reload()} loading={loading} icon={<RefreshCw className="size-4" />}>{tr("Refresh")}</Button>
          </div>
          <div className="overflow-x-auto pb-2">
            <SeatMap decks={data.layout.decks} seats={data.seats} selected={quota === "TQ" ? [] : selected} onToggle={toggle} disabled={!data.bookingOpen || quota === "TQ"} />
          </div>
          <p className="mt-3 text-center text-xs text-muted">{tr("Seats are held for 10 minutes once you continue. Unpaid holds are released automatically.")}</p>
        </section>

        <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          <div className="card p-5">
            <h2 className="font-semibold">{tr("Boarding & dropping")}</h2>
            <div className="mt-3 space-y-3">
              <PointSelect id="boarding" label={tr("Boarding point")} points={bus.boardingPoints} value={boarding} onChange={setBoarding} />
              <PointSelect id="dropping" label={tr("Dropping point")} points={bus.droppingPoints} value={dropping} onChange={setDropping} />
            </div>
          </div>
          {quota === "TQ" && data.tatkal ? (
            <div className="card p-5">
              <h2 className="font-semibold">{tr("Tatkal seats")}</h2>
              <p className="mt-1 text-sm text-muted">
                {tr("Choose how many seats you need. When Tatkal is open the server picks free Tatkal seats for you, side by side where it can, and holds them for {0} minutes while you pay.", data.tatkal.holdMinutes)}
              </p>
              <label htmlFor="tq-count" className="label mt-3">{tr("Seats")}</label>
              <select id="tq-count" className="input" value={tqCount} onChange={(e) => setTqCount(Number(e.target.value))}>
                {Array.from({ length: data.tatkal.maxSeats }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              {msg && <Alert kind={msg.kind} className="mt-3">{msg.text}</Alert>}
              <Button
                block
                size="lg"
                className="mt-4"
                onClick={reserveTatkal}
                loading={busy}
                disabled={!data.bookingOpen || !["AVAILABLE", "LIMITED_AVAILABILITY"].includes(data.tatkal.status) || data.tatkal.free < tqCount}
                icon={<ArrowRight className="size-4" />}
              >
                {data.tatkal.status === "NOT_OPEN" ? tr("Tatkal not open yet") : data.tatkal.free < tqCount && data.tatkal.status !== "CLOSED" ? tr("Only {0} Tatkal seat{1} free", data.tatkal.free, data.tatkal.free === 1 ? "" : "s") : data.tatkal.status === "CLOSED" ? tr("Tatkal closed") : tr("Get Tatkal seats")}
              </Button>
              {data.tatkal.held > 0 && <p className="mt-2 text-xs text-muted">{tr("{0} Tatkal seat{1} held by customers paying now; any not paid for in time come back.", data.tatkal.held, data.tatkal.held === 1 ? " is" : "s are")}</p>}
            </div>
          ) : (
          <div className="card p-5">
            <h2 className="font-semibold">{tr("Your selection")}</h2>
            {selected.length ? (
              <ul className="mt-3 space-y-1.5 text-sm">
                {selected.map((id) => {
                  const s = seatById.get(id)!;
                  return (
                    <li key={id} className="flex items-center justify-between">
                      <span>{tr("Seat {0} {1}", <b>{s.label}</b>, <span className="text-xs text-muted">({say(s.deck)}, {say(s.kind)})</span>)} {s.ladies && <Badge tone="red" className="ml-1">{tr("Ladies")}</Badge>}</span>
                      <Money paise={s.pricePaise} />
                    </li>
                  );
                })}
                <li className="flex justify-between border-t border-line pt-2 text-base font-semibold"><span>{tr("Base fare")}</span><Money paise={total} /></li>
              </ul>
            ) : (
              <p className="mt-2 text-sm text-muted">{tr("No seats selected yet. Tap an available seat on the map.")}</p>
            )}
            {msg && <Alert kind={msg.kind} className="mt-3">{msg.text}</Alert>}
            <Button block size="lg" className="mt-4" onClick={proceed} loading={busy} disabled={!data.bookingOpen || !selected.length} icon={<ArrowRight className="size-4" />}>
              {tr("Continue to passenger details")}
            </Button>
          </div>
          )}
        </aside>
      </div>
      {quota === "GN" && selected.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white p-3 shadow-[0_-4px_16px_rgba(16,24,40,0.08)] lg:hidden no-print">
          <div className="flex items-center justify-between gap-3">
            <div className="text-sm">{tr("{0} seat{1} ·", <b>{selected.length}</b>, selected.length > 1 ? "s" : "")}{" "}<Money paise={total} className="font-semibold" /></div>
            <Button onClick={proceed} loading={busy} disabled={!data.bookingOpen}>{tr("Continue")}</Button>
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
        {points.map((p) => <option key={p.id} value={p.id}>{p.time}{p.dayOffset ? ` (+${p.dayOffset}d)` : ""} · {p.name}{p.cityId && !p.name.toLowerCase().includes((getCity(p.cityId)?.name ?? p.cityId).toLowerCase().split(" ")[0]!) ? `, ${getCity(p.cityId)?.name ?? p.cityId}` : ""}</option>)}
      </select>
    </div>
  );
}
