import { clsx } from "clsx";
import { formatINR, type FareBreakdown } from "@shared";
import { say, tr, useLang } from "@/i18n";

export function FareSummary({ fare, title = tr("Fare summary"), note }: { fare: FareBreakdown | null; title?: string; note?: string }) {
  useLang();
  return (
    <div>
      <h2 className="font-semibold">{title}</h2>
      {fare ? (
        <dl className="mt-3 space-y-2 text-sm">
          {fare.lines.map((l) => (
            <div key={l.label} className="flex justify-between gap-3">
              <dt className="text-muted">{say(l.label)}</dt>
              <dd className={clsx("whitespace-nowrap tabular-nums", l.amountPaise < 0 && "text-green-700")}>{l.amountPaise < 0 ? `− ${formatINR(-l.amountPaise)}` : formatINR(l.amountPaise)}</dd>
            </div>
          ))}
          <div className="flex justify-between border-t border-line pt-2 text-base font-bold">
            <dt>{tr("Total payable")}</dt>
            <dd className="tabular-nums">{formatINR(fare.totalPaise)}</dd>
          </div>
        </dl>
      ) : (
        <p className="mt-2 text-sm text-muted">{tr("Calculating…")}</p>
      )}
      {note && <p className="mt-2 text-xs text-muted">{note}</p>}
    </div>
  );
}
