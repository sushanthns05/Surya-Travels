import { clsx } from "clsx";
import { Check, CircleDot, X } from "lucide-react";
import { formatINR, type SeatState } from "@shared";
import { say, tr, useLang } from "@/i18n";

export interface SeatView {
  id: string;
  label: string;
  deck: "lower" | "upper";
  row: number;
  col: number;
  kind: "seater" | "sleeper";
  category: string;
  state: SeatState;
  ladies: boolean;
  pricePaise: number;
}

export interface DeckView {
  deck: "lower" | "upper";
  rows: number;
  cols: number;
}

export function seatAriaLabel(s: SeatView, selected: boolean): string {
  const status = selected ? tr("selected") : s.state === "AVAILABLE" || s.state === "MINE" ? tr("available") : s.state === "HELD" ? tr("temporarily held by another customer") : s.state === "TATKAL" ? tr("Tatkal seat, given out by the server in Tatkal booking") : tr("booked");
  return tr("Seat {0}, {1} deck {2}{3}, {4}, {5}", s.label, say(s.deck), say(s.kind), s.ladies ? tr(", reserved for women") : "", formatINR(s.pricePaise), status);
}

export function isSelectable(s: SeatView): boolean {
  return s.state === "AVAILABLE" || s.state === "MINE";
}

export function SeatMap({
  decks,
  seats,
  selected,
  onToggle,
  disabled,
}: {
  decks: DeckView[];
  seats: SeatView[];
  selected: string[];
  onToggle: (seatId: string) => void;
  disabled?: boolean;
}) {
  return (
    <div>
      <div className="flex flex-wrap justify-center gap-6">
        {decks.map((d) => (
          <Deck key={d.deck} deck={d} seats={seats.filter((s) => s.deck === d.deck)} selected={selected} onToggle={onToggle} disabled={disabled} />
        ))}
      </div>
      <SeatLegend tatkal={seats.some((x) => x.state === "TATKAL")} />
    </div>
  );
}

function Deck({ deck, seats, selected, onToggle, disabled }: { deck: DeckView; seats: SeatView[]; selected: string[]; onToggle: (id: string) => void; disabled?: boolean }) {
  useLang();
  const sleeper = seats.some((s) => s.kind === "sleeper");
  return (
    <section aria-label={tr("{0} deck", deck.deck === "lower" ? tr("Lower") : tr("Upper"))} className="rounded-2xl border-2 border-line bg-white p-3 sm:p-4">
      <div className="mb-3 flex items-center justify-between border-b border-dashed border-line pb-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{deck.deck === "lower" ? tr("Lower deck") : tr("Upper deck")}</h3>
        {deck.deck === "lower" ? (
          <span className="flex items-center gap-1 text-xs text-muted" aria-label={tr("Driver")}>
            <CircleDot className="size-5 text-navy-900" aria-hidden />{" "}{tr("Driver")}
          </span>
        ) : (
          <span className="h-5" />
        )}
      </div>
      <div
        className="grid gap-1.5 sm:gap-2"
        style={{ gridTemplateColumns: `repeat(${deck.cols}, minmax(0, ${sleeper ? "2.6rem" : "2.5rem"}))`, gridTemplateRows: `repeat(${deck.rows}, ${sleeper ? "4.6rem" : "2.6rem"})` }}
      >
        {seats.map((s) => {
          const isSel = selected.includes(s.id);
          const selectable = isSelectable(s) && !disabled;
          return (
            <button
              key={s.id}
              type="button"
              style={{ gridColumn: s.col + 1, gridRow: s.row + 1 }}
              disabled={!selectable && !isSel}
              onClick={() => onToggle(s.id)}
              aria-pressed={isSel}
              aria-label={seatAriaLabel(s, isSel)}
              title={`${s.label} · ${formatINR(s.pricePaise)}${s.ladies ? tr(" · Ladies") : ""}`}
              className={clsx(
                "relative flex flex-col items-center justify-center rounded-md border-2 text-[0.65rem] font-semibold leading-tight transition-colors",
                isSel && "border-royal-600 bg-royal-600 text-white",
                !isSel && selectable && !s.ladies && "border-green-600/60 bg-white text-green-800 hover:bg-green-50",
                !isSel && selectable && s.ladies && "border-pink-500/70 bg-pink-50 text-pink-800 hover:bg-pink-100",
                !isSel && !selectable && s.state === "TATKAL" && "cursor-not-allowed border-orange-400 bg-orange-50 text-orange-800",
                !isSel && !selectable && s.state !== "TATKAL" && "cursor-not-allowed border-line bg-[repeating-linear-gradient(135deg,#eef0f3_0,#eef0f3_4px,#e2e5ea_4px,#e2e5ea_8px)] text-muted",
              )}
            >
              {isSel ? <Check className="size-3.5" aria-hidden /> : s.state === "TATKAL" ? <span className="text-[0.55rem] font-bold" aria-hidden>{tr("TQ")}</span> : !selectable ? <X className="size-3.5" aria-hidden /> : null}
              <span>{s.label}</span>
              {s.ladies && !isSel && <span className="absolute right-0.5 top-0.5 text-[0.55rem] font-bold" aria-hidden>L</span>}
              {sleeper && <span className={clsx("mt-0.5 text-[0.6rem] font-medium", isSel ? "text-white/80" : "text-muted")}>₹{Math.round(s.pricePaise / 100)}</span>}
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function SeatLegend({ tatkal = false }: { tatkal?: boolean }) {
  useLang();
  const item = (cls: string, label: string, mark?: React.ReactNode) => (
    <li className="flex items-center gap-2">
      <span className={clsx("grid size-6 place-items-center rounded border-2 text-[0.6rem] font-bold", cls)} aria-hidden>{mark}</span>
      {label}
    </li>
  );
  return (
    <ul className="mt-4 flex flex-wrap justify-center gap-x-5 gap-y-2 text-xs text-ink" aria-label={tr("Seat legend")}>
      {item("border-green-600/60 bg-white", tr("Available"))}
      {item("border-royal-600 bg-royal-600 text-white", tr("Selected"), <Check className="size-3" />)}
      {item("border-line bg-[repeating-linear-gradient(135deg,#eef0f3_0,#eef0f3_3px,#e2e5ea_3px,#e2e5ea_6px)] text-muted", tr("Booked / held"), <X className="size-3" />)}
      {item("border-pink-500/70 bg-pink-50 text-pink-800", tr("Ladies reserved"), "L")}
      {tatkal && item("border-orange-400 bg-orange-50 text-orange-800", tr("Tatkal seat"), "TQ")}
    </ul>
  );
}
