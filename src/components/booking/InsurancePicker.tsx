import { useEffect } from "react";
import { ExternalLink, ShieldCheck } from "lucide-react";
import { useAsync } from "@/hooks/useAsync";
import { publicApi } from "@/services/api";
import { formatINR, INSURANCE_MIN_AGE, type InsuranceChoice, type InsuranceCompany, type InsuranceMode } from "@shared";
import { tr, useLang } from "@/i18n";

type Offered = Omit<InsuranceCompany, "active" | "modes">;
const sum = (rupees: number) => formatINR(rupees * 100);

/** Optional travel insurance. Nothing is chosen for the customer, and it stays hidden while no company is offered. */
export function InsurancePicker({ mode, value, onChange, trips = 1 }: { mode: InsuranceMode; value: InsuranceChoice | null; onChange: (v: InsuranceChoice | null) => void; trips?: number }) {
  useLang();
  const { data } = useAsync(() => publicApi<{ companies: Offered[] }>("insuranceOptions", { mode }).catch(() => ({ companies: [] })), [mode]);
  // Never keep a choice the customer can no longer have at the price they saw.
  const gone = !!data && !!value && !data.companies.some((c) => c.id === value.companyId && c.premiumPaise === value.premiumPaise);
  useEffect(() => { if (gone) onChange(null); }, [gone, onChange]);
  if (!data?.companies.length) return null;
  const row = "flex cursor-pointer items-start gap-3 rounded-lg border border-line px-3 py-3 text-sm has-[:checked]:border-royal-600 has-[:checked]:bg-royal-50/50";
  return (
    <section className="card p-5">
      <h2 className="flex items-center gap-2 font-semibold"><ShieldCheck className="size-4 text-muted" aria-hidden />{tr("Travel insurance (optional)")}</h2>
      <p className="mt-1 text-sm text-muted">{tr("Accident cover for this journey from an insurance company. Children under {0} and passengers who stay waitlisted are not covered.", INSURANCE_MIN_AGE)}</p>
      <div className="mt-3 grid gap-2" role="radiogroup" aria-label={tr("Travel insurance (optional)")}>
        <label className={row}>
          <input type="radio" name="insurance" className="mt-0.5 size-4 accent-royal-600" checked={!value} onChange={() => onChange(null)} />
          {tr("No insurance")}
        </label>
        {data.companies.map((c) => (
          <div key={c.id} className={row}>
            <input id={`insurance-${c.id}`} type="radio" name="insurance" className="mt-0.5 size-4 accent-royal-600" checked={value?.companyId === c.id} onChange={() => onChange({ companyId: c.id, premiumPaise: c.premiumPaise })} />
            <div className="min-w-0 flex-1">
              <label htmlFor={`insurance-${c.id}`} className="flex cursor-pointer flex-wrap justify-between gap-x-3">
                <b>{c.name}</b>
                <span className="font-semibold tabular-nums">{trips > 1 ? tr("{0} per passenger, each way", formatINR(c.premiumPaise, { decimals: true })) : tr("{0} per passenger", formatINR(c.premiumPaise, { decimals: true }))}</span>
              </label>
              <ul className="mt-1 text-muted">
                <li>{tr("Death: {0}", sum(c.deathRupees))}</li>
                {c.disabilityRupees > 0 && <li>{tr("Disability: {0}", sum(c.disabilityRupees))}</li>}
                {c.hospitalRupees > 0 && <li>{tr("Hospital costs: up to {0}", sum(c.hospitalRupees))}</li>}
              </ul>
              <a href={c.termsUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 font-semibold text-royal-700 hover:underline">{tr("Policy terms")}<ExternalLink className="size-3.5" aria-hidden /></a>
            </div>
          </div>
        ))}
      </div>
      {value && <p className="mt-3 text-xs text-muted">{tr("We share the insured passengers' names, ages and journey, and your contact details, with this company. It settles claims. The premium is not refunded if you cancel.")}</p>}
    </section>
  );
}
