import { useState } from "react";
import { Minus, Plus, UtensilsCrossed } from "lucide-react";
import { Alert, Button, Modal, SelectInput, StatusBadge } from "@/components/common/ui";
import { useAsync } from "@/hooks/useAsync";
import { tr, useLang } from "@/i18n";
import { customerApi, errorMessage } from "@/services/api";
import type { Booking } from "@/services/bookings";
import { formatDateTimeIST, formatINR, MEAL_STATUS_LABELS, mealTotal, type MealOptions, type MealOrder } from "@shared";

const Mark = ({ veg }: { veg: boolean }) => (
  <span role="img" aria-label={veg ? tr("Vegetarian") : tr("Non-vegetarian")} className={`grid size-4 shrink-0 place-items-center border ${veg ? "border-green-700" : "border-red-700"}`}>
    <span className={`size-2 rounded-full ${veg ? "bg-green-700" : "bg-red-700"}`} />
  </span>
);

/** Meals for a train journey: ordered here, paid for when they are handed over. Hidden while there is nothing to order. */
export function MealOrders({ booking }: { booking: Booking }) {
  useLang();
  const { data, refresh } = useAsync(() => customerApi<MealOptions>("getMealOptions", { bookingId: booking.id }), [booking.id, booking.status, booking.journey.boardAt?.code]);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!data || (!data.allowed && !data.orders.length)) return null;
  const canChange = (o: MealOrder) => o.status === "ORDERED" && data.stops.some((s) => s.code === o.station);
  const cancel = async (o: MealOrder) => {
    setBusy(o.id);
    setError(null);
    try {
      await customerApi("cancelMealOrder", { bookingId: booking.id, station: o.station });
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="card mb-4 p-4 text-sm" aria-label={tr("Meals")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">{tr("Meals on the train")}</h2>
          <p className="text-muted">{tr("Order now and pay when your meal is handed to you.")}</p>
        </div>
        {data.allowed && <Button size="sm" variant="outline" icon={<UtensilsCrossed className="size-4" />} onClick={() => setOpen(data.stops[0]!.code)}>{tr("Order a meal")}</Button>}
      </div>
      {error && <Alert kind="error" className="mt-3">{error}</Alert>}
      {!!data.orders.length && (
        <ul className="mt-3 divide-y divide-line border-t border-line">
          {data.orders.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{o.items.map((i) => `${i.qty} × ${i.name}`).join(", ")}</p>
                <p className="text-xs text-muted">{o.stationName} · {formatDateTimeIST(o.dueEpoch)}</p>
                {o.status !== "CANCELLED" && <p className="text-xs">{tr("Pay {0} on delivery", formatINR(o.totalPaise))}</p>}
              </div>
              <StatusBadge status={o.status === "ORDERED" ? "PENDING" : o.status === "DELIVERED" ? "CONFIRMED" : "CANCELLED"} label={MEAL_STATUS_LABELS[o.status]} />
              {canChange(o) && (
                <span className="flex gap-3 text-xs font-semibold">
                  <button className="text-royal-700" onClick={() => setOpen(o.station)}>{tr("Change")}</button>
                  <button className="text-red-700 disabled:opacity-50" disabled={busy === o.id} onClick={() => void cancel(o)}>{tr("Cancel order")}</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && <MealDialog booking={booking} options={data} station={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); void refresh(); }} />}
    </section>
  );
}

function MealDialog({ booking, options, station, onClose, onDone }: { booking: Booking; options: MealOptions; station: string; onClose: () => void; onDone: () => void }) {
  useLang();
  const ordered = (code: string) => Object.fromEntries((options.orders.find((o) => o.station === code && o.status === "ORDERED")?.items ?? []).map((i) => [i.id, i.qty]));
  const [at, setAt] = useState(station);
  const [qty, setQty] = useState<Record<string, number>>(() => ordered(station));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stop = options.stops.find((s) => s.code === at)!;
  const lines = stop.items.filter((i) => qty[i.id]).map((i) => ({ ...i, qty: qty[i.id]! }));
  const count = lines.reduce((n, l) => n + l.qty, 0);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await customerApi("placeMealOrder", { bookingId: booking.id, station: at, items: lines.map(({ id, qty: q }) => ({ id, qty: q })) });
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={tr("Order a meal")} footer={<><Button variant="outline" onClick={onClose}>{tr("Close")}</Button><Button loading={busy} disabled={!count} onClick={save}>{count ? tr("Order for {0}", formatINR(mealTotal(lines))) : tr("Order")}</Button></>}>
      <div className="space-y-4 text-sm">
        <SelectInput label={tr("Deliver at")} value={at} onChange={(e) => { setAt(e.target.value); setQty(ordered(e.target.value)); }} options={options.stops.map((s) => ({ value: s.code, label: `${s.name} · ${formatDateTimeIST(s.dueEpoch)}` }))} />
        <p className="text-xs text-muted">{tr("You can order, change or cancel until {0}.", formatDateTimeIST(stop.closesAt))}</p>
        <ul className="divide-y divide-line">
          {stop.items.map((i) => (
            <li key={i.id} className="flex items-center gap-3 py-3">
              <Mark veg={i.veg} />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{i.name}</p>
                {i.description && <p className="text-xs text-muted">{i.description}</p>}
                <p className="text-xs">{formatINR(i.pricePaise)}</p>
              </div>
              <div className="flex items-center gap-1">
                <button className="grid size-9 place-items-center rounded-lg border border-line disabled:opacity-40" aria-label={tr("One less {0}", i.name)} disabled={!qty[i.id]} onClick={() => setQty({ ...qty, [i.id]: (qty[i.id] ?? 0) - 1 })}><Minus className="size-4" /></button>
                <span className="w-6 text-center font-semibold tabular-nums" aria-live="polite">{qty[i.id] ?? 0}</span>
                <button className="grid size-9 place-items-center rounded-lg border border-line disabled:opacity-40" aria-label={tr("One more {0}", i.name)} disabled={count >= options.maxItems} onClick={() => setQty({ ...qty, [i.id]: (qty[i.id] ?? 0) + 1 })}><Plus className="size-4" /></button>
              </div>
            </li>
          ))}
        </ul>
        {count >= options.maxItems && <p className="text-xs text-amber-800">{tr("You can order up to {0} items at a station.", options.maxItems)}</p>}
        <p className="rounded-lg bg-canvas px-3 py-2">{tr("Nothing is charged now. Pay the staff when they bring your meal to your berth.")}</p>
        {error && <Alert kind="error">{error}</Alert>}
      </div>
    </Modal>
  );
}
