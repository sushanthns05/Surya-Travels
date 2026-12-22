import { clsx } from "clsx";
import { useQuotaOptions } from "@/hooks/useQuotas";
import type { Quota } from "@shared";

/** Buttons to switch between General, Tatkal and the other quotas on offer. */
export function QuotaPicker({ value, onChange }: { value: Quota; onChange: (q: Quota) => void }) {
  const options = useQuotaOptions();
  return (
    <div className="flex flex-wrap items-center gap-1 rounded-lg border border-line bg-white p-1" role="radiogroup" aria-label="Quota">
      {options.map((o) => (
        <button key={o.code} type="button" role="radio" aria-checked={value === o.code} onClick={() => onChange(o.code)} className={clsx("rounded-md px-3 py-1 text-sm font-semibold", value === o.code ? "bg-navy-900 text-white" : "text-muted hover:text-ink")}>
          {o.name}
        </button>
      ))}
    </div>
  );
}
