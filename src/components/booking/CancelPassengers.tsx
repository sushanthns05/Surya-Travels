import type { Booking } from "@/services/bookings";
import { tr, useLang } from "@/i18n";

/** Positions of the passengers still travelling on a booking. */
export const travelling = (b: Booking) => b.passengers.flatMap((p, i) => (p.allocation?.status === "CAN" ? [] : [i]));

/** Whether passengers can be cancelled one by one: a confirmed train ticket with more than one person left on it. */
export const canCancelSome = (b: Booking) => b.mode === "train" && b.status === "CONFIRMED" && travelling(b).length > 1;

/** Tick boxes choosing who is cancelled. */
export function CancelPassengers({ booking, selected, onChange, disabled }: { booking: Booking; selected: number[]; onChange: (positions: number[]) => void; disabled?: boolean }) {
  useLang();
  return (
    <fieldset disabled={disabled}>
      <legend className="label">{tr("Passengers to cancel")}</legend>
      <ul className="divide-y divide-line rounded-lg border border-line">
        {travelling(booking).map((i) => {
          const p = booking.passengers[i]!;
          return (
            <li key={i}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm">
                <input type="checkbox" className="size-4 accent-royal-600" checked={selected.includes(i)} onChange={(e) => onChange(e.target.checked ? [...selected, i].sort((a, b) => a - b) : selected.filter((x) => x !== i))} />
                <span className="min-w-0 flex-1 truncate font-medium">{p.name} <span className="font-normal text-muted">({p.age})</span></span>
                <span className="shrink-0 text-xs text-muted">{p.allocation?.label ?? ""}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
