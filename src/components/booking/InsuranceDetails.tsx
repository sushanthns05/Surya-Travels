import { formatINR, type BookingInsurance } from "@shared";
import { tr, useLang } from "@/i18n";

/** The insurance sold with a ticket: who is covered, for how much, and how to claim. */
export function InsuranceDetails({ insurance: i, names }: { insurance: BookingInsurance; names: string[] }) {
  useLang();
  const sum = (rupees: number) => formatINR(rupees * 100);
  return (
    <section className="text-sm">
      <h2 className="font-semibold">{tr("Travel insurance")}</h2>
      <p className="mt-2">{tr("{0}, policy {1}", <b>{i.company}</b>, i.policyNo)}</p>
      <p className="text-muted">{tr("Covers {0}", names.join(", "))}</p>
      <p className="text-muted">{[tr("Death: {0}", sum(i.deathRupees)), i.disabilityRupees > 0 && tr("Disability: {0}", sum(i.disabilityRupees)), i.hospitalRupees > 0 && tr("Hospital costs: up to {0}", sum(i.hospitalRupees))].filter(Boolean).join(" · ")}</p>
      <p className="mt-1">
        {tr("Claims:")} <a className="font-semibold text-royal-700" href={`tel:${i.claimPhone.replace(/[ -]/g, "")}`}>{i.claimPhone}</a>
        {i.claimEmail && <> · <a className="font-semibold text-royal-700" href={`mailto:${i.claimEmail}`}>{i.claimEmail}</a></>} · <a className="font-semibold text-royal-700" href={i.termsUrl} target="_blank" rel="noreferrer">{tr("Policy terms")}</a>
      </p>
    </section>
  );
}
