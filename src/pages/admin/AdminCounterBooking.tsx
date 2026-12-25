import { useMemo, useState } from "react";
import { Plus, Search, Trash2 } from "lucide-react";
import { Alert, Button, Money, PageHeader, SelectInput, TextInput } from "@/components/common/ui";
import { adminApi, errorMessage, publicApi } from "@/services/api";
import { useAsync } from "@/hooks/useAsync";
import { BERTH_LABELS } from "@/components/booking/PassengerForm";
import { InsurancePicker } from "@/components/booking/InsurancePicker";
import { blankIdProof, idProofPayload, IdProofFields, validateIdProof } from "@/components/booking/IdProofFields";
import { addDays, BERTH_RULE_LABELS, berthPreferencesFor, berthRulesFor, CHILD_FREE_AGE, formatDateIST, HELD_QUOTA_HELP, HELD_QUOTAS, isHeldQuota, isTatkalClass, QUOTA_NAMES, quotaOffered, quotaPassengerError, todayIST, TRAIN_CLASS_NAMES, type BerthRule, type InsuranceChoice, type FareBreakdown, type Quota, type QuotaSettings, type TrainClass } from "@shared";
import { useCanEdit } from "./AdminApp";
import { AdminSection } from "./adminCommon";
import { BookingDetails } from "./AdminBookings";

interface TrainInfo {
  id: string;
  number: string;
  name: string;
  runningDays: number[];
  classes: { classCode: TrainClass; capacity: number }[];
  stops: { code: string; name: string; departure: string | null; arrival: string | null; day: number }[];
}
interface Pax { name: string; age: string; gender: "M" | "F" | "O"; berthPreference: string }
interface Result { bookingId: string; reference: string; fare: FareBreakdown; passengers: { name: string; allocation: { label: string } | null }[] }

const blank = (): Pax => ({ name: "", age: "", gender: "M", berthPreference: "NO_PREF" });
const newKey = () => `counter-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

/** Book a train ticket for a customer at a Surya Travels counter (payment collected by staff). */
export function AdminCounterBooking() {
  const canEdit = useCanEdit();
  const [number, setNumber] = useState("");
  const [train, setTrain] = useState<TrainInfo | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [date, setDate] = useState(addDays(todayIST(), 1));
  const [cls, setCls] = useState<TrainClass | "">("");
  const [quota, setQuota] = useState<Quota>("GN");
  const [pax, setPax] = useState<Pax[]>([blank()]);
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [method, setMethod] = useState<"CASH" | "UPI" | "CARD">("CASH");
  const [payRef, setPayRef] = useState("");
  const [berthRule, setBerthRule] = useState<BerthRule>("NONE");
  const [idProof, setIdProof] = useState(blankIdProof);
  const [idErrors, setIdErrors] = useState<Record<string, string>>({});
  const { data: config } = useAsync(() => publicApi<{ booking?: { requireIdProof: boolean } }>("getConfig"), []);
  const { data: quotas } = useAsync(() => adminApi<QuotaSettings>("getQuotaSettings", {}), []);
  const offered = cls && quotas ? HELD_QUOTAS.filter((q) => quotaOffered(quotas, q, cls) && (q !== "PT" || isTatkalClass(cls))) : [];
  const maxPax = quota === "TQ" ? 4 : isHeldQuota(quota) ? (quotas?.quotas[quota].maxPassengers ?? 6) : 6;
  const idRequired = config?.booking?.requireIdProof ?? true;
  const [insurance, setInsurance] = useState<InsuranceChoice | null>(null);
  const [offerKey, setOfferKey] = useState(0);
  const [useBlocked, setUseBlocked] = useState(false);
  const [quote, setQuote] = useState<FareBreakdown | null>(null);
  const [busy, setBusy] = useState<"find" | "quote" | "book" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [key, setKey] = useState(newKey);

  const fromIdx = train?.stops.findIndex((s) => s.code === from) ?? -1;
  const toOptions = useMemo(() => (train && fromIdx >= 0 ? train.stops.slice(fromIdx + 1) : []), [train, fromIdx]);

  const rules = cls ? berthRulesFor(cls).filter((r) => r !== "NONE" || !isHeldQuota(quota)) : [];
  const rule = rules.includes(berthRule) ? berthRule : (rules[0] ?? "NONE");

  const find = async () => {
    setBusy("find");
    setError(null);
    setQuote(null);
    try {
      const t = await adminApi<TrainInfo>("findTrainByNumber", { number: number.trim() });
      setTrain(t);
      setFrom(t.stops[0].code);
      setTo(t.stops[t.stops.length - 1].code);
      setCls(t.classes[0]?.classCode ?? "");
    } catch (e) {
      setTrain(null);
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const passengers = () => pax.map((p) => ({ name: p.name.trim(), age: Number(p.age), gender: p.gender, berthPreference: p.berthPreference }));
  const validPax = pax.every((p) => p.name.trim().length >= 2 && Number(p.age) >= 1 && Number(p.age) <= 120);

  const getQuote = async () => {
    if (!train || !cls) return;
    if (!validPax) return setError("Fill in every passenger's name and age.");
    const wrong = quotaPassengerError(quota, passengers(), maxPax);
    if (wrong) return setError(wrong);
    setBusy("quote");
    setError(null);
    try {
      const r = await adminApi<{ fare: FareBreakdown }>("counterQuote", { trainId: train.id, classCode: cls, quota, from, to, date, passengers: passengers().map((p) => ({ age: p.age, gender: p.gender })), insurance });
      setQuote(r.fare);
    } catch (e) {
      setError(errorMessage(e));
      setOfferKey((k) => k + 1);
    } finally {
      setBusy(null);
    }
  };

  const book = async () => {
    if (!train || !cls || !quote) return;
    if (!/^[6-9]\d{9}$/.test(phone.trim())) return setError("Enter the customer's 10-digit mobile number.");
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Enter the customer's email (the ticket is sent there).");
    const badId = validateIdProof(idProof, idRequired);
    setIdErrors(badId);
    if (Object.keys(badId).length) return setError("Enter the photo ID type and its last 4 characters.");
    if (!confirm(`Confirm counter booking for ${pax.length} passenger${pax.length > 1 ? "s" : ""}: collect ₹${(quote.totalPaise / 100).toFixed(2)} by ${method.toLowerCase()}?`)) return;
    setBusy("book");
    setError(null);
    try {
      const r = await adminApi<Result>("createCounterBooking", {
        booking: { mode: "train", trainId: train.id, date, from, to, classCode: cls, quota, passengers: passengers(), berthRule: rule, quotedTotalPaise: quote.totalPaise, insurance, idProof: idProofPayload(idProof), contact: { phone: phone.trim(), email: email.trim().toLowerCase() }, idempotencyKey: key },
        method,
        ...(payRef.trim() ? { paymentReference: payRef.trim() } : {}),
        useBlocked: quota === "GN" && useBlocked,
      });
      setResult(r);
      setQuote(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const reset = () => {
    setResult(null);
    setPax([blank()]);
    setPhone("");
    setEmail("");
    setPayRef("");
    setBerthRule("NONE");
    setIdProof(blankIdProof());
    setIdErrors({});
    setInsurance(null);
    setQuote(null);
    setKey(newKey());
  };

  if (!canEdit) return <Alert kind="info">Only Ops and Super Admins can make counter bookings.</Alert>;

  return (
    <div>
      <PageHeader title="Counter booking" subtitle="Book a train ticket for a customer at a Surya Travels counter. Fares are the same as online with no convenience fee; collect the payment before confirming." />

      {result ? (
        <AdminSection title="Ticket booked">
          <div className="space-y-3 p-4 text-sm">
            <Alert kind="success">
              Booking <b className="font-mono">{result.reference}</b> is confirmed. Amount collected <b><Money paise={result.fare.totalPaise} /></b>. The ticket has been emailed to the customer, who can check it any time under PNR Status with the reference and phone number.
            </Alert>
            <ul className="space-y-1">
              {result.passengers.map((p, i) => (
                <li key={i}><b>{p.name}</b>: {p.allocation?.label ?? "—"}</li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setViewing(result.bookingId)}>Open booking</Button>
              <Button onClick={reset}>New counter booking</Button>
            </div>
          </div>
        </AdminSection>
      ) : (
        <div className="space-y-4">
          <form
            className="card grid gap-3 p-4 sm:grid-cols-[1fr_auto] sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              void find();
            }}
          >
            <TextInput label="Train number" inputMode="numeric" placeholder="e.g. 93701" value={number} onChange={(e) => setNumber(e.target.value)} />
            <Button type="submit" loading={busy === "find"} icon={<Search className="size-4" />}>Find train</Button>
          </form>

          {train && (
            <AdminSection title={`${train.number} ${train.name}`}>
              <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
                <SelectInput label="From" value={from} onChange={(e) => { setFrom(e.target.value); setQuote(null); const i = train.stops.findIndex((s) => s.code === e.target.value); if (train.stops.findIndex((s) => s.code === to) <= i) setTo(train.stops[i + 1]?.code ?? ""); }} options={train.stops.slice(0, -1).map((s) => ({ value: s.code, label: `${s.name} (${s.code})${s.departure ? ` · ${s.departure}` : ""}` }))} />
                <SelectInput label="To" value={to} onChange={(e) => { setTo(e.target.value); setQuote(null); }} options={toOptions.map((s) => ({ value: s.code, label: `${s.name} (${s.code})${s.arrival ? ` · ${s.arrival}` : ""}` }))} />
                <TextInput label="Journey date (at boarding station)" type="date" min={todayIST()} value={date} onChange={(e) => { setDate(e.target.value); setQuote(null); }} />
                <SelectInput label="Class" value={cls} onChange={(e) => { setCls(e.target.value as TrainClass); setQuota("GN"); setQuote(null); }} options={train.classes.map((c) => ({ value: c.classCode, label: `${c.classCode} — ${TRAIN_CLASS_NAMES[c.classCode]}` }))} />
                <SelectInput label="Quota" value={quota} onChange={(e) => { setQuota(e.target.value as Quota); setQuote(null); }} options={[{ value: "GN", label: "General" }, ...(cls && isTatkalClass(cls) ? [{ value: "TQ", label: "Tatkal" }] : []), ...offered.map((q) => ({ value: q, label: QUOTA_NAMES[q] }))]} />
                {quota === "GN" && (
                  <label className="flex items-center gap-2 self-end pb-2 text-sm">
                    <input type="checkbox" checked={useBlocked} onChange={(e) => setUseBlocked(e.target.checked)} />
                    Use blocked (counter) berths first
                  </label>
                )}
              </div>
              {isHeldQuota(quota) && <p className="px-4 pb-1 text-sm">{HELD_QUOTA_HELP[quota]}</p>}
              <p className="px-4 text-xs text-muted">{formatDateIST(date)} · a passenger under {CHILD_FREE_AGE} travels free without a berth.</p>

              <div className="space-y-2 p-4">
                <h3 className="text-sm font-semibold">Passengers</h3>
                {pax.map((p, i) => (
                  <div key={i} className="grid gap-2 sm:grid-cols-[1fr_6rem_8rem_10rem_auto] sm:items-end">
                    <TextInput label={`Passenger ${i + 1} name`} value={p.name} onChange={(e) => { setPax(pax.map((x, k) => (k === i ? { ...x, name: e.target.value } : x))); setQuote(null); }} />
                    <TextInput label="Age" type="number" min={1} max={120} value={p.age} onChange={(e) => { setPax(pax.map((x, k) => (k === i ? { ...x, age: e.target.value } : x))); setQuote(null); }} />
                    <SelectInput label="Gender" value={p.gender} onChange={(e) => setPax(pax.map((x, k) => (k === i ? { ...x, gender: e.target.value as Pax["gender"] } : x)))} options={[{ value: "M", label: "Male" }, { value: "F", label: "Female" }, { value: "O", label: "Other" }]} />
                    <SelectInput label="Preference" value={p.berthPreference} onChange={(e) => setPax(pax.map((x, k) => (k === i ? { ...x, berthPreference: e.target.value } : x)))} options={(cls ? berthPreferencesFor(cls) : (["NO_PREF"] as const)).map((v) => ({ value: v, label: BERTH_LABELS[v]! }))} />
                    <Button variant="ghost" aria-label={`Remove passenger ${i + 1}`} disabled={pax.length === 1} onClick={() => { setPax(pax.filter((_, k) => k !== i)); setQuote(null); }} icon={<Trash2 className="size-4" />} />
                  </div>
                ))}
                <Button size="sm" variant="outline" icon={<Plus className="size-4" />} disabled={pax.length >= maxPax} onClick={() => { setPax([...pax, blank()]); setQuote(null); }}>Add passenger</Button>
              </div>

              <div className="space-y-3 px-4">
                <SelectInput label="Booking condition" value={rule} onChange={(e) => setBerthRule(e.target.value as BerthRule)} options={rules.map((r) => ({ value: r, label: BERTH_RULE_LABELS[r] }))} />
                <IdProofFields value={idProof} onChange={setIdProof} errors={idErrors} required={idRequired} holder={pax.find((p) => Number(p.age) >= 12)?.name.trim() || "one passenger aged 12 or over"} />
              </div>

              <div className="grid gap-3 p-4 sm:grid-cols-2">
                <TextInput label="Customer mobile" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
                <TextInput label="Customer email (ticket is sent here)" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>

              <div className="px-4 pb-4"><InsurancePicker key={offerKey} mode="train" value={insurance} onChange={(v) => { setInsurance(v); setQuote(null); }} /></div>

              <div className="flex flex-wrap items-center gap-3 border-t border-line p-4">
                <Button variant="outline" loading={busy === "quote"} onClick={getQuote}>Get fare</Button>
                {quote && (
                  <p className="text-sm">
                    Collect <b className="text-lg"><Money paise={quote.totalPaise} /></b> <span className="text-muted">({quote.lines.map((l) => l.label).join(", ")})</span>
                  </p>
                )}
              </div>

              {quote && (
                <div className="grid gap-3 border-t border-line p-4 sm:grid-cols-[12rem_1fr_auto] sm:items-end">
                  <SelectInput label="Payment collected by" value={method} onChange={(e) => setMethod(e.target.value as typeof method)} options={[{ value: "CASH", label: "Cash" }, { value: "UPI", label: "UPI" }, { value: "CARD", label: "Card" }]} />
                  <TextInput label={method === "UPI" ? "UPI reference (12-digit UTR)" : method === "CARD" ? "Card slip / approval number" : "Receipt number (optional)"} value={payRef} onChange={(e) => setPayRef(e.target.value)} />
                  <Button loading={busy === "book"} onClick={book}>Confirm booking</Button>
                </div>
              )}
            </AdminSection>
          )}
          {error && <Alert kind="error">{error}</Alert>}
        </div>
      )}
      {viewing && <BookingDetails id={viewing} onClose={() => setViewing(null)} onChanged={() => undefined} />}
    </div>
  );
}
