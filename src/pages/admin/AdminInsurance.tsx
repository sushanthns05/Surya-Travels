import { useState } from "react";
import { Download, Pencil, Plus } from "lucide-react";
import { Alert, Badge, Button, Modal, PageHeader, SelectInput, Spinner, Tabs, TextInput } from "@/components/common/ui";
import { useAsync } from "@/hooks/useAsync";
import { adminApi, ApiError, errorMessage } from "@/services/api";
import { addDays, formatDateTimeIST, formatINR, INSURANCE_MODES, todayIST, type InsuranceCompany, type InsuranceMode } from "@shared";
import { useCanEdit } from "./AdminApp";
import { AdminSection, FieldErrors, TableWrap } from "./adminCommon";

const MODE_LABEL: Record<InsuranceMode, string> = { train: "Trains", bus: "Buses", flight: "Flights" };
interface Insured { companyId: string; company: string; policyNo: string; mode: InsuranceMode; bookingId: string; reference: string; name: string; age: string; gender: string; service: string; from: string; to: string; departEpoch: number; arriveEpoch: number; phone: string; email: string; premiumPaise: number }
const price = (paise: number) => formatINR(paise, { decimals: true });

/** Insurance companies customers can choose at checkout, and the insured passengers to report to each of them. */
export function AdminInsurance() {
  const [tab, setTab] = useState<"companies" | "passengers">("companies");
  const list = useAsync(() => adminApi<{ companies: InsuranceCompany[] }>("listInsuranceCompanies"), []);
  const companies = list.data?.companies ?? [];
  return (
    <div className="space-y-4">
      <PageHeader title="Travel insurance" subtitle="Customers may add insurance for ₹0.25 to ₹0.75 per passenger and journey. The insurance company gives the cover and settles claims." />
      {list.data && !companies.some((c) => c.active) && <Alert kind="info">Customers don't see insurance yet. Add a company you have an agreement with, then switch it on.</Alert>}
      {list.error && <Alert kind="error">{list.error}</Alert>}
      <Tabs value={tab} onChange={setTab} tabs={[{ value: "companies", label: "Companies" }, { value: "passengers", label: "Insured passengers" }]} />
      {list.loading && !list.data ? <Spinner /> : tab === "companies" ? <Companies companies={companies} refresh={list.refresh} /> : <Passengers companies={companies} />}
    </div>
  );
}

function Companies({ companies, refresh }: { companies: InsuranceCompany[]; refresh: () => unknown }) {
  const canEdit = useCanEdit();
  const [editing, setEditing] = useState<InsuranceCompany | "new" | null>(null);
  return (
    <AdminSection title="Insurance companies" actions={canEdit && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>Add company</Button>}>
      {!companies.length ? <p className="p-6 text-center text-sm text-muted">No insurance company has been added.</p> : (
        <ul className="divide-y divide-line">
          {companies.map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-4 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{c.name} <Badge tone={c.active ? "green" : "neutral"}>{c.active ? "On sale" : "Off"}</Badge></p>
                <p className="text-xs text-muted">{c.modes.map((m) => MODE_LABEL[m]).join(", ")} · {c.policyNo ? `policy ${c.policyNo}` : "no policy number yet"}{c.deathRupees > 0 && ` · death cover ${formatINR(c.deathRupees * 100)}`}</p>
              </div>
              <b className="tabular-nums">{price(c.premiumPaise)}</b>
              {canEdit && <button className="rounded p-1.5 hover:bg-canvas" aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)}><Pencil className="size-4" /></button>}
            </li>
          ))}
        </ul>
      )}
      {editing && <Editor initial={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void refresh(); }} />}
    </AdminSection>
  );
}

function Editor({ initial, onClose, onSaved }: { initial: InsuranceCompany | null; onClose: () => void; onSaved: () => void }) {
  const text = (n?: number) => (n ? String(n) : "");
  const [f, setF] = useState({
    name: initial?.name ?? "", premium: initial ? (initial.premiumPaise / 100).toFixed(2) : "", policyNo: initial?.policyNo ?? "",
    death: text(initial?.deathRupees), disability: text(initial?.disabilityRupees), hospital: text(initial?.hospitalRupees),
    claimPhone: initial?.claimPhone ?? "", claimEmail: initial?.claimEmail ?? "", termsUrl: initial?.termsUrl ?? "",
  });
  const [modes, setModes] = useState<InsuranceMode[]>(initial?.modes ?? [...INSURANCE_MODES]);
  const [active, setActive] = useState(initial?.active ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const input = (key: keyof typeof f) => ({ value: f[key], onChange: (e: { target: { value: string } }) => setF({ ...f, [key]: e.target.value }) });
  const save = async () => {
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      await adminApi("upsertInsuranceCompany", {
        ...(initial ? { id: initial.id } : {}), name: f.name, premiumPaise: Math.round(Number(f.premium) * 100), modes, policyNo: f.policyNo,
        deathRupees: Number(f.death), disabilityRupees: Number(f.disability), hospitalRupees: Number(f.hospital), claimPhone: f.claimPhone, claimEmail: f.claimEmail, termsUrl: f.termsUrl, active,
      });
      onSaved();
    } catch (e) {
      if (e instanceof ApiError) setErrors(e.fields);
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={initial ? `Edit ${initial.name}` : "Add an insurance company"} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="space-y-3">
        <TextInput label="Company name" maxLength={80} {...input("name")} />
        <TextInput label="Premium per passenger and journey (₹0.25 to ₹0.75)" type="number" min={0.25} max={0.75} step={0.01} {...input("premium")} hint="The full price the customer pays, taxes included." />
        <fieldset className="text-sm">
          <legend className="label">Offered on</legend>
          <div className="flex flex-wrap gap-4">{INSURANCE_MODES.map((m) => <label key={m} className="flex items-center gap-2"><input type="checkbox" checked={modes.includes(m)} onChange={(e) => setModes(e.target.checked ? [...modes, m] : modes.filter((x) => x !== m))} /> {MODE_LABEL[m]}</label>)}</div>
        </fieldset>
        <TextInput label="Policy number (your agreement with the company)" maxLength={60} {...input("policyNo")} />
        <div className="grid gap-3 sm:grid-cols-3">
          <TextInput label="Death cover (₹)" type="number" min={0} {...input("death")} />
          <TextInput label="Disability cover (₹)" type="number" min={0} {...input("disability")} />
          <TextInput label="Hospital costs (₹)" type="number" min={0} {...input("hospital")} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Claims phone" type="tel" {...input("claimPhone")} />
          <TextInput label="Claims email (optional)" type="email" {...input("claimEmail")} />
        </div>
        <TextInput label="Link to the policy terms" type="url" placeholder="https://" {...input("termsUrl")} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Offer to customers</label>
        <p className="text-xs text-muted">Offer a company only after it has agreed to cover your passengers. Tickets already sold keep the price and cover they were sold with.</p>
        <FieldErrors fields={errors} />
        {error && <Alert kind="error">{error}</Alert>}
      </div>
    </Modal>
  );
}

function csvOf(rows: Insured[]) {
  const head = ["Company", "Policy", "Reference", "Passenger", "Age", "Gender", "Travel", "Service", "From", "To", "Departs (IST)", "Arrives (IST)", "Phone", "Email", "Premium (INR)"];
  // A name that starts like a formula must stay text when the file is opened in a spreadsheet.
  const cell = (v: string) => `"${(/^[=@\t\r]|^[+-](?!\d+$)/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
  return [head, ...rows.map((r) => [r.company, r.policyNo, r.reference, r.name, r.age, r.gender, r.mode, r.service, r.from, r.to, formatDateTimeIST(r.departEpoch), formatDateTimeIST(r.arriveEpoch), r.phone, r.email, (r.premiumPaise / 100).toFixed(2)])].map((l) => l.map(cell).join(",")).join("\r\n");
}

function Passengers({ companies }: { companies: InsuranceCompany[] }) {
  const [from, setFrom] = useState(todayIST());
  const [to, setTo] = useState(todayIST());
  const [companyId, setCompanyId] = useState("");
  const { data, loading, error } = useAsync(() => adminApi<{ rows: Insured[] }>("listInsuredPassengers", { from, to, ...(companyId ? { companyId } : {}) }), [from, to, companyId]);
  const rows = data?.rows ?? [];
  const due = new Map<string, { count: number; paise: number }>();
  for (const r of rows) { const d = due.get(r.company) ?? { count: 0, paise: 0 }; due.set(r.company, { count: d.count + 1, paise: d.paise + r.premiumPaise }); }
  const save = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff", csvOf(rows)], { type: "text/csv" }));
    a.download = `insured-${from}${to === from ? "" : `-to-${to}`}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <>
      <div className="card flex flex-wrap items-end gap-3 p-4">
        <TextInput label="Journeys from" type="date" value={from} onChange={(e) => { if (!e.target.value) return; setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} />
        <TextInput label="to" type="date" min={from} max={addDays(from, 30)} value={to} onChange={(e) => e.target.value && setTo(e.target.value)} />
        <SelectInput label="Company" value={companyId} onChange={(e) => setCompanyId(e.target.value)} options={[{ value: "", label: "All companies" }, ...companies.map((c) => ({ value: c.id, label: c.name }))]} />
        <Button variant="outline" icon={<Download className="size-4" />} disabled={!rows.length} onClick={save}>Download list</Button>
      </div>
      <p className="text-sm text-muted">Send this list to the insurance company before the journeys start. Only passengers with a confirmed booking who are not waitlisted are on it. Flight passengers are listed as adult or child, without a date of birth.</p>
      {!!due.size && <p className="card p-4 text-sm"><b>Premium collected for:</b> {[...due].map(([n, d]) => `${n} ${price(d.paise)} (${d.count})`).join(", ")}</p>}
      <AdminSection title={`${rows.length} insured ${rows.length === 1 ? "passenger" : "passengers"}`}>
        {error ? <div className="p-4"><Alert kind="error">{error}</Alert></div> : loading && !data ? <Spinner /> : !rows.length ? <p className="p-6 text-center text-sm text-muted">Nobody is insured on these days.</p> : (
          <TableWrap>
            <table className="table-base min-w-[56rem]">
              <thead><tr><th>Departs</th><th>Journey</th><th>Passenger</th><th>Contact</th><th>Company</th><th>Premium</th></tr></thead>
              <tbody>
                {rows.map((r, n) => (
                  <tr key={`${r.bookingId}-${n}`}>
                    <td className="whitespace-nowrap">{formatDateTimeIST(r.departEpoch)}</td>
                    <td className="text-xs"><b>{r.service}</b><br />{r.from} to {r.to}</td>
                    <td>{r.name}<span className="block text-xs text-muted">{r.age} · {r.gender} · {r.reference}</span></td>
                    <td className="text-xs">{r.phone}<br />{r.email}</td>
                    <td className="text-xs">{r.company}<br />{r.policyNo}</td>
                    <td className="tabular-nums">{price(r.premiumPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </AdminSection>
    </>
  );
}
