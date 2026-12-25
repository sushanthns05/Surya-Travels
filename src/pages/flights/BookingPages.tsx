import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { CheckCircle2, Clock, Download, Hourglass, Lock, Radar, ShieldCheck, XCircle } from "lucide-react";
import { Alert, Button, EmptyState, Field, Modal, Money, SelectInput, Spinner, StatusBadge, TextInput } from "@/components/common/ui";
import { SuryaPayUpi } from "@/components/payments/SuryaPayUpi";
import { AirlineLogo, useFlightConfig } from "@/components/flights/bits";
import { changeText, freeCancelText, OfferPrice, refundText, SliceDetails, SliceRow } from "@/components/flights/OfferCard";
import { InsuranceDetails } from "@/components/booking/InsuranceDetails";
import { InsurancePicker } from "@/components/booking/InsurancePicker";
import { orRefresh, useResume } from "@/app/newRelease";
import { useAuth } from "@/contexts/AuthContext";
import { useAsync, useLiveRefresh } from "@/hooks/useAsync";
import { formatCountdown, useCountdown } from "@/hooks/useCountdown";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { ApiError, errorMessage } from "@/services/api";
import * as api from "@/services/flights";
import { useMasterList } from "@/services/savedPassengers";
import { splitName } from "@/utils/masterList";
import { saveGeneratedFile } from "@/native/platform";
import { loadRazorpay } from "@/utils/razorpay";
import { formatDateTimeIST, formatINR, insurableFlyers, todayIST, type InsuranceChoice } from "@shared";
import { flightContactSchema, flightPassengerSchema, passengerProblems, type FlightBookingStatus, type FlightBookingView, type FlightOffer, type FlightPassengerInput, type PaxType } from "@shared/flights";
import { mark, say, tr, useLang } from "@/i18n";
import { CountrySelect } from "./CountrySelect";

const PAX: Record<PaxType, string> = { adult: mark("Adult"), child: mark("Child"), infant: mark("Infant") };
interface Form { offerPassengerId: string; title: string; givenName: string; familyName: string; bornOn: string; gender: string; nationality: string; number: string; issuingCountry: string; expiresOn: string; travellerId: string | null; saved: string | null; pick: string }
const blank = (id: string): Form => ({ offerPassengerId: id, title: "", givenName: "", familyName: "", bornOn: "", gender: "", nationality: "IN", number: "", issuingCountry: "IN", expiresOn: "", travellerId: null, saved: null, pick: "" });
const toInput = (f: Form) => ({ offerPassengerId: f.offerPassengerId, title: f.title, givenName: f.givenName, familyName: f.familyName, bornOn: f.bornOn, gender: f.gender, nationality: f.nationality, passport: f.number ? { number: f.number, issuingCountry: f.issuingCountry, expiresOn: f.expiresOn } : null, travellerId: f.number ? null : f.travellerId });

function OfferSummary({ offer }: { offer: FlightOffer }) {
  return (
    <section className="card space-y-5 p-5">
      <div className="flex items-center gap-3"><AirlineLogo carrier={offer.owner} /><p className="font-semibold">{offer.owner.name}</p></div>
      {offer.slices.map((s) => <div key={s.id} className="space-y-3"><SliceRow slice={s} /><SliceDetails slice={s} /></div>)}
      <p className="text-sm text-muted">{[refundText(offer), freeCancelText(offer), changeText(offer)].filter(Boolean).join(" · ")}</p>
    </section>
  );
}

export function FlightBookPage() {
  useLang();
  useDocumentTitle(tr("Passenger details"));
  const { offerId = "" } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const config = useFlightConfig();
  const loaded = useAsync(() => api.getOffer(offerId), [offerId]);
  const travellers = useAsync(() => api.listTravellers().catch(() => ({ travellers: [] })), []);
  const family = useMasterList();
  // People whose flight details are saved already are offered once, with their passport.
  const flyers = travellers.data?.travellers ?? [];
  const others = family.people.filter((p) => !flyers.some((t) => `${t.givenName} ${t.familyName}`.trim().toLowerCase() === p.name.toLowerCase()));
  const offer = loaded.data?.offer;
  const [forms, setForms] = useState<Form[]>([]);
  const [contact, setContact] = useState({ email: user?.email ?? "", phone: "+91" });
  const [extras, setExtras] = useState<Record<string, number>>({});
  const [insurance, setInsurance] = useState<InsuranceChoice | null>(null);
  const [offerKey, setOfferKey] = useState(0);
  const [emailUpdates, setEmailUpdates] = useState(true);
  const [agreed, setAgreed] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [step, setStep] = useState<"details" | "review">("details");
  const [busy, setBusy] = useState(false);
  // One key for this checkout: pressing the button twice makes one booking.
  const [key] = useState(() => crypto.randomUUID());
  const left = useCountdown(offer?.expiresAt);
  useEffect(() => { if (offer) setForms((f) => (f.length === offer.passengers.length ? f : offer.passengers.map((p) => blank(p.id)))); }, [offer]);

  const extrasPaise = offer ? offer.services.reduce((n, s) => n + (extras[s.id] ?? 0) * (s.pricePaise ?? 0), 0) : 0;
  const insurancePaise = offer && insurance ? insurance.premiumPaise * insurableFlyers(offer.passengers).length * offer.slices.length : 0;
  const total = (offer?.inr?.totalPaise ?? 0) + extrasPaise + insurancePaise;
  const set = (i: number, patch: Partial<Form>) => setForms((f) => f.map((x, n) => (n === i ? { ...x, ...patch } : x)));

  const check = (e: FormEvent) => {
    e.preventDefault();
    const out: Record<string, string> = {};
    const parsed: FlightPassengerInput[] = [];
    forms.forEach((f, i) => {
      const r = flightPassengerSchema.safeParse(toInput(f));
      if (r.success) parsed.push(r.data);
      else for (const x of r.error.issues) out[`${i}.${x.path.join(".")}`] ??= x.message;
    });
    const c = flightContactSchema.safeParse(contact);
    if (!c.success) for (const x of c.error.issues) out[`contact.${x.path.join(".")}`] ??= x.message;
    if (parsed.length === forms.length) Object.assign(out, passengerProblems(offer!, parsed, todayIST()));
    setErrors(out);
    if (Object.keys(out).length) return setProblem(tr("Please check the details marked in red."));
    setProblem(null);
    setStep("review");
    window.scrollTo({ top: 0 });
  };
  const book = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const passengers = forms.map((f) => flightPassengerSchema.parse(toInput(f)));
      const r = await api.createFlightBooking({ offerId, passengers, contact: flightContactSchema.parse(contact), services: Object.entries(extras).filter(([, n]) => n > 0).map(([id, quantity]) => ({ id, quantity })), acceptedTotalPaise: total, insurance, idempotencyKey: key, emailUpdates });
      navigate(`/flights/pay/${r.id}`, { replace: true });
    } catch (e) {
      setProblem(errorMessage(e));
      setOfferKey((k) => k + 1);
      if (e instanceof ApiError && e.code === "aborted") void loaded.refresh();
      setBusy(false);
    }
  };

  if (loaded.loading || config.loading) return <Spinner label={tr("Checking this fare with the airline")} className="py-24" />;
  if (!offer || left === 0) return <div className="container-page py-10"><EmptyState icon={<XCircle className="size-6" />} title={tr("This fare is no longer available")} action={<Link to="/flights"><Button>{tr("Search flights")}</Button></Link>}>{loaded.error ? say(loaded.error) : tr("Airline fares are held for a short time only. Please search again.")}</EmptyState></div>;
  const blocked = config.data?.booking.reason ?? (offer.inr ? null : "Prices in rupees are not set up for this airline yet, so it cannot be booked.");
  const err = (i: number, k: string) => errors[`${i}.${k}`];

  return (
    <div className="container-page py-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{step === "details" ? tr("Passenger details") : tr("Review your trip")}</h1>
        <p className="rounded-lg bg-sun-50 px-3 py-2 text-sm font-semibold text-amber-900" role="timer"><Clock className="mr-1 inline size-4" />{tr("Fare held for {0}", formatCountdown(left))}</p>
      </div>
      {blocked && <Alert kind="warning" className="mb-4">{say(blocked)}</Alert>}
      {problem && <Alert kind="error" className="mb-4">{say(problem)}</Alert>}
      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="min-w-0 space-y-5">
          {step === "review" && <OfferSummary offer={offer} />}
          {step === "review" ? (
            <section className="card p-5 text-sm">
              <h2 className="mb-3 font-semibold">{tr("Passengers")}</h2>
              <ul className="space-y-2">{forms.map((f, i) => <li key={f.offerPassengerId} className="flex flex-wrap justify-between gap-2"><span className="font-medium">{f.givenName} {f.familyName}</span><span className="text-muted">{say(PAX[offer.passengers[i]!.type])}{(f.number || f.saved) && ` · ${tr("Passport {0}", f.number ? `••••${f.number.slice(-3)}` : f.saved!)}`}</span></li>)}</ul>
              <p className="mt-3 text-muted">{contact.email} · {contact.phone}</p>
              <label className="mt-4 flex gap-2"><input type="checkbox" className="mt-0.5 size-4 accent-royal-600" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /><span>{tr("The names match the travel documents. I accept the airline's fare rules and the Surya Travels terms.")}</span></label>
              <div className="mt-4 flex flex-wrap gap-2"><Button variant="outline" onClick={() => setStep("details")}>{tr("Edit details")}</Button><Button disabled={!agreed || !!blocked} loading={busy} onClick={() => void book()} icon={<Lock className="size-4" />}>{tr("Continue to payment")}</Button></div>
            </section>
          ) : (
            <form onSubmit={check} noValidate className="space-y-5">
              {forms.map((f, i) => {
                const slot = offer.passengers[i]!;
                const docs = offer.documentsRequired || offer.documentTypes.includes("passport");
                return (
                  <fieldset key={f.offerPassengerId} className="card p-5">
                    <legend className="float-left w-full font-semibold">{tr("Passenger {0}", i + 1)} · {say(PAX[slot.type])}</legend>
                    <div className="clear-both space-y-4 pt-3">
                      {flyers.length + others.length > 0 && (
                        <SelectInput label={tr("Use a saved passenger")} value={f.pick} onChange={(e) => {
                          const pick = e.target.value;
                          const m = others.find((x) => `m:${x.id}` === pick);
                          if (m) return set(i, { ...blank(f.offerPassengerId), ...splitName(m.name), title: m.gender === "M" ? "mr" : "", bornOn: m.bornOn ?? "", gender: m.gender === "O" ? "" : m.gender.toLowerCase(), nationality: (m.nationality ?? "Indian") === "Indian" ? "IN" : "", pick });
                          const t = flyers.find((x) => x.id === pick);
                          set(i, t ? { pick, title: t.title, givenName: t.givenName, familyName: t.familyName, bornOn: t.bornOn, gender: t.gender, nationality: t.nationality, number: "", expiresOn: "", travellerId: t.passport ? t.id : null, saved: t.passport?.masked ?? null } : { ...blank(f.offerPassengerId) });
                        }} options={[{ value: "", label: tr("Type the details") }, ...flyers.map((t) => ({ value: t.id, label: `${t.givenName} ${t.familyName}` })), ...others.map((p) => ({ value: `m:${p.id}`, label: p.name }))]} />
                      )}
                      <p className="text-xs text-muted">{tr("Enter names exactly as in the travel document. Airlines may refuse boarding if they differ.")}</p>
                      <div className="grid gap-4 sm:grid-cols-[7rem_1fr_1fr]">
                        <SelectInput label={tr("Title")} required value={f.title} error={err(i, "title")} onChange={(e) => set(i, { title: e.target.value })} options={[["", "—"], ["mr", "Mr"], ["ms", "Ms"], ["mrs", "Mrs"], ["miss", "Miss"]].map(([value, label]) => ({ value: value!, label: label! }))} />
                        <TextInput label={tr("First and middle names")} required value={f.givenName} error={err(i, "givenName")} onChange={(e) => set(i, { givenName: e.target.value })} autoComplete="off" />
                        <TextInput label={tr("Last name")} required value={f.familyName} error={err(i, "familyName")} onChange={(e) => set(i, { familyName: e.target.value })} autoComplete="off" />
                      </div>
                      <div className="grid gap-4 sm:grid-cols-3">
                        <TextInput label={tr("Date of birth")} type="date" required max={todayIST()} value={f.bornOn} error={err(i, "bornOn")} onChange={(e) => set(i, { bornOn: e.target.value })} />
                        <SelectInput label={tr("Gender in document")} required value={f.gender} error={err(i, "gender")} onChange={(e) => set(i, { gender: e.target.value })} options={[{ value: "", label: "—" }, { value: "f", label: tr("Female") }, { value: "m", label: tr("Male") }]} />
                        <CountrySelect label={tr("Nationality")} value={f.nationality} onChange={(v) => set(i, { nationality: v })} error={err(i, "nationality")} />
                      </div>
                      {docs && (f.travellerId && !f.number ? (
                        <p className="flex flex-wrap items-center gap-3 rounded-lg bg-canvas p-3 text-sm"><ShieldCheck className="size-4 text-green-700" aria-hidden />{tr("Using the saved passport {0}", f.saved!)}<button type="button" className="font-semibold text-royal-700" onClick={() => set(i, { travellerId: null, saved: null })}>{tr("Enter another")}</button></p>
                      ) : (
                        <div className="grid gap-4 sm:grid-cols-3">
                          <TextInput label={tr("Passport number")} required={offer.documentsRequired} value={f.number} error={err(i, "passport.number") ?? err(i, "passport")} onChange={(e) => set(i, { number: e.target.value.toUpperCase() })} autoComplete="off" spellCheck={false} />
                          <TextInput label={tr("Passport expiry date")} type="date" required={offer.documentsRequired} min={todayIST()} value={f.expiresOn} error={err(i, "passport.expiresOn")} onChange={(e) => set(i, { expiresOn: e.target.value })} />
                          <CountrySelect label={tr("Issued by")} value={f.issuingCountry} onChange={(v) => set(i, { issuingCountry: v })} error={err(i, "passport.issuingCountry")} />
                        </div>
                      ))}
                      {err(i, "_form") && <p className="text-sm text-red-600" role="alert">{say(err(i, "_form")!)}</p>}
                    </div>
                  </fieldset>
                );
              })}
              {offer.services.some((s) => s.pricePaise !== null) && (
                <section className="card p-5">
                  <h2 className="font-semibold">{tr("Extra bags")}</h2>
                  <ul className="mt-3 space-y-3">{offer.services.filter((s) => s.pricePaise !== null).map((s) => {
                    const who = s.passengerIds.map((id) => offer.passengers.findIndex((p) => p.id === id) + 1).join(", ");
                    const where = offer.slices.flatMap((x) => x.segments).filter((g) => s.segmentIds.includes(g.id)).map((g) => `${g.from.iata}-${g.to.iata}`).join(", ");
                    return <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 text-sm"><span><span className="font-medium">{s.label}</span><span className="block text-xs text-muted">{tr("Passenger {0}", who)} · {where}</span></span><span className="flex items-center gap-3"><Money paise={s.pricePaise!} /><select className="input w-20 py-1.5" aria-label={`${s.label}, ${tr("Passenger {0}", who)}, ${where}`} value={extras[s.id] ?? 0} onChange={(e) => setExtras((x) => ({ ...x, [s.id]: Number(e.target.value) }))}>{Array.from({ length: s.maxQuantity + 1 }, (_, n) => <option key={n}>{n}</option>)}</select></span></li>;
                  })}</ul>
                </section>
              )}
              <InsurancePicker key={offerKey} mode="flight" value={insurance} onChange={setInsurance} trips={offer.slices.length} />
              <section className="card p-5">
                <h2 className="mb-3 font-semibold">{tr("Contact details")}</h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextInput label={tr("Email")} type="email" required value={contact.email} error={errors["contact.email"]} onChange={(e) => setContact((c) => ({ ...c, email: e.target.value }))} autoComplete="email" />
                  <TextInput label={tr("Mobile with country code")} type="tel" required value={contact.phone} error={errors["contact.phone"]} onChange={(e) => setContact((c) => ({ ...c, phone: e.target.value.replace(/[^\d+]/g, "") }))} autoComplete="tel" />
                </div>
                <label className="mt-4 flex gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-4 accent-royal-600" checked={emailUpdates} onChange={(e) => setEmailUpdates(e.target.checked)} />{tr("Email me about gates, delays and departure on the day of travel")}</label>
              </section>
              <p className="flex gap-2 text-xs text-muted"><Lock className="size-4 shrink-0" aria-hidden />{tr("Passport details are encrypted and are sent only to the airline.")}</p>
              <Button type="submit" size="lg">{tr("Review your trip")}</Button>
            </form>
          )}
        </div>
        <aside className="h-fit space-y-4 lg:sticky lg:top-20">
          <div className="card p-5 text-sm">
            <h2 className="mb-3 font-semibold">{tr("Price")}</h2>
            {offer.inr ? <PriceLines base={offer.inr.basePaise} tax={offer.inr.taxPaise} fee={offer.inr.serviceFeePaise} extras={extrasPaise} insurance={insurancePaise} total={total} /> : <OfferPrice offer={offer} className="text-xl font-bold" />}
            {offer.inr && offer.total.currency !== "INR" && <p className="mt-3 text-xs text-muted">{tr("The airline charges {0} {1}. You pay in rupees at the rate {2}.", offer.total.currency, offer.total.amount, offer.inr.rate)}</p>}
          </div>
          {step === "details" && <OfferSummary offer={offer} />}
        </aside>
      </div>
    </div>
  );
}

function PriceLines({ base, tax, fee, extras, insurance, total }: { base: number | null; tax: number | null; fee: number; extras: number; insurance: number; total: number }) {
  const line = (label: string, paise: number) => <div className="flex justify-between py-1"><dt className="text-muted">{label}</dt><dd><Money paise={paise} /></dd></div>;
  return (
    <dl>
      {base === null || tax === null ? line(tr("Fare with taxes"), total - fee - extras - insurance) : <>{line(tr("Fare"), base)}{line(tr("Taxes and airline charges"), tax)}</>}
      {extras > 0 && line(tr("Extra bags"), extras)}
      {insurance > 0 && line(tr("Travel insurance"), insurance)}
      {fee > 0 && line(tr("Service fee"), fee)}
      <div className="mt-2 flex justify-between border-t border-line pt-3 text-base font-bold"><dt>{tr("Total")}</dt><dd><Money paise={total} /></dd></div>
    </dl>
  );
}

// ───────────── payment ─────────────
export function FlightPayPage() {
  useLang();
  useDocumentTitle(tr("Payment"));
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const b = useAsync(() => api.getFlightBooking(id), [id]);
  const order = useAsync(() => api.payOrder(id), [id]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const booking = b.data?.booking;
  const left = useCountdown(booking?.expiresAt);
  const done = useCallback(() => navigate(`/flights/booking/${id}`, { replace: true }), [navigate, id]);
  useEffect(() => { if (booking && booking.status !== "AWAITING_PAYMENT") done(); }, [booking, done]);

  const razorpay = async () => {
    const o = order.data;
    if (o?.mode !== "razorpay") return;
    setBusy(true);
    setProblem(null);
    try {
      await loadRazorpay();
      const w = new window.Razorpay!({
        key: o.keyId, order_id: o.orderId, amount: o.amountPaise, currency: "INR", name: "Surya Travels", description: o.reference, prefill: o.prefill,
        handler: (r: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => {
          // The booking page shows what the server knows, also if this answer is lost: the webhook tells the server too.
          api.verifyPay({ id, razorpayOrderId: r.razorpay_order_id, razorpayPaymentId: r.razorpay_payment_id, razorpaySignature: r.razorpay_signature }).then(done).catch((e) => { setProblem(errorMessage(e)); setBusy(false); });
        },
        modal: { ondismiss: () => setBusy(false) },
      });
      w.open();
    } catch (e) {
      setProblem(errorMessage(e));
      setBusy(false);
    }
  };
  if (b.loading || order.loading) return <Spinner label={tr("Preparing payment")} className="py-24" />;
  if (!booking || !order.data || left === 0) return <div className="container-page py-10"><EmptyState icon={<XCircle className="size-6" />} title={tr("This booking cannot be paid")} action={<Link to="/flights"><Button>{tr("Search flights")}</Button></Link>}>{say(b.error ?? order.error ?? "The payment window for this booking has expired. Please search again.")}</EmptyState></div>;
  const o = order.data;
  return (
    <div className="container-page max-w-4xl py-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-bold">{tr("Complete your payment")}</h1><p className="text-sm text-muted">{booking.reference}</p></div>
        <p className="rounded-lg bg-sun-50 px-3 py-2 text-sm font-semibold text-amber-900" role="timer"><Clock className="mr-1 inline size-4" />{tr("Pay within {0}", formatCountdown(left))}</p>
      </div>
      {(problem ?? booking.paymentNote) && <Alert kind="error" className="mb-4">{say(problem ?? booking.paymentNote!)}</Alert>}
      <div className="grid gap-6 md:grid-cols-[1fr_20rem]">
        <section className="card p-5">
          <Alert kind="info" className="mb-4">{tr("Paying does not confirm the flight. We book with the airline after your payment is checked, and refund you in full if the airline cannot confirm.")}</Alert>
          {o.mode === "upi" ? <SuryaPayUpi amountPaise={o.amountPaise} reference={o.reference} configured={o.configured} upiId={o.upiId} payeeName={o.payeeName} upiUri={o.upiUri} onSubmitUtr={async (utr) => { await api.submitUtr(id, utr); done(); }} /> : <Button size="lg" block loading={busy} onClick={() => void razorpay()} icon={<Lock className="size-4" />}>{tr("Pay {0}", formatINR(o.amountPaise))}</Button>}
          {o.demo && <div className="mt-4 flex gap-2 border-t border-line pt-4"><Button variant="outline" loading={busy} onClick={() => { setBusy(true); api.testPay(id, "success").then(done).catch((e) => { setProblem(errorMessage(e)); setBusy(false); }); }}>Test payment (local only)</Button><Button variant="ghost" onClick={() => void api.testPay(id, "failure").then(() => b.refresh())}>Fail it</Button></div>}
        </section>
        <aside className="card h-fit p-5 text-sm"><PriceLines base={booking.fare.basePaise} tax={booking.fare.taxPaise} fee={booking.fare.serviceFeePaise} extras={booking.fare.servicesPaise} insurance={booking.fare.insurancePaise} total={booking.fare.totalPaise} /></aside>
      </div>
    </div>
  );
}

// ───────────── the booking ─────────────
const HEAD: Record<FlightBookingStatus, { title: string; text: string; Icon: typeof Clock; tone: string }> = {
  AWAITING_PAYMENT: { title: mark("Waiting for your payment"), text: mark("Nothing is booked yet."), Icon: Clock, tone: "text-amber-700" },
  PAYMENT_REVIEW: { title: mark("We are checking your payment"), text: mark("A person checks each UPI payment. The flight is not booked yet, and fares can expire: if that happens you get a full refund."), Icon: Hourglass, tone: "text-amber-700" },
  PAYMENT_RECEIVED: { title: mark("Booking with the airline"), text: mark("We have your payment. The flight is not confirmed until the airline answers."), Icon: Hourglass, tone: "text-royal-600" },
  ORDERING: { title: mark("Booking with the airline"), text: mark("We have your payment. The flight is not confirmed until the airline answers."), Icon: Hourglass, tone: "text-royal-600" },
  NEEDS_REVIEW: { title: mark("Waiting for the airline"), text: mark("The airline has not given a clear answer yet. We keep checking. Please do not book again: you will get either a ticket or a full refund."), Icon: Hourglass, tone: "text-amber-700" },
  CONFIRMED: { title: mark("Confirmed by the airline"), text: mark("Use the airline booking reference to check in with the airline."), Icon: CheckCircle2, tone: "text-green-700" },
  FAILED: { title: mark("This flight was not booked"), text: mark("You have no ticket for this trip."), Icon: XCircle, tone: "text-red-700" },
  CANCELLED: { title: mark("Booking cancelled"), text: mark("You have no ticket for this trip."), Icon: XCircle, tone: "text-muted" },
  EXPIRED: { title: mark("Booking expired"), text: mark("It was not paid in time, so nothing was booked."), Icon: XCircle, tone: "text-muted" },
};
export async function downloadFlightTicket(b: FlightBookingView): Promise<void> {
  const [{ jsPDF }, { buildFlightTicket }, { DEFAULT_CONTACT }] = await orRefresh(`ticket:${b.id}`, () => Promise.all([import("jspdf"), import("@shared/flightTicketPdf"), import("@/services/content")]));
  const doc = buildFlightTicket(b, { email: DEFAULT_CONTACT.email, phone: DEFAULT_CONTACT.phone }, jsPDF as never) as unknown as InstanceType<typeof jsPDF>;
  const filename = `SuryaTravels-${b.reference}.pdf`;
  await saveGeneratedFile({ filename, mimeType: "application/pdf", base64: () => doc.output("datauristring").split(",")[1] ?? "", browserSave: () => doc.save(filename) });
}
/** Surya's own flight is known by number and date, so the page opens the very flight that was booked. */
const trackLink = (offer: FlightOffer, g: FlightOffer["slices"][number]["segments"][number]) => (offer.provider === "surya" ? `/flights/live/surya-${g.id.replace("_", "-")}` : `/flights/status?flight=${encodeURIComponent(g.flightNumber)}`);

export function FlightBookingPage() {
  useLang();
  useDocumentTitle(tr("Flight booking"));
  const { id = "" } = useParams();
  const r = useAsync(() => api.getFlightBooking(id), [id]);
  const b = r.data?.booking;
  useLiveRefresh(r.refresh, 10_000, !!b && ["PAYMENT_REVIEW", "PAYMENT_RECEIVED", "ORDERING", "NEEDS_REVIEW"].includes(b.status));
  const [quote, setQuote] = useState<{ quoteId: string; refundPaise: number; paidPaise: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try { await work(); } catch (e) { setProblem(errorMessage(e)); setQuote(null); } finally { setBusy(false); }
  };
  useResume(!!b, (what) => (what === `ticket:${id}` && b!.ticketed ? void act(() => downloadFlightTicket(b!)) : false));
  if (r.loading) return <Spinner label={tr("Loading booking")} className="py-24" />;
  if (!b) return <div className="container-page py-10"><EmptyState title={tr("Booking not found")}>{r.error && say(r.error)}</EmptyState></div>;
  const h = HEAD[b.status];
  const upcoming = b.offer.slices[0]!.segments[0]!.departEpoch > r.data!.now;
  return (
    <div className="container-page max-w-5xl space-y-5 py-6">
      <section className="card p-5" role="status">
        <div className="flex gap-4">
          <h.Icon className={`size-9 shrink-0 ${h.tone}`} aria-hidden />
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold">{say(h.title)}</h1>
            <p className="mt-1 text-sm text-muted">{say(b.failureReason ?? h.text)}</p>
            <dl className="mt-4 flex flex-wrap gap-x-10 gap-y-3 text-sm">
              {b.airlinePnr && <div><dt className="text-xs text-muted">{tr("Airline booking reference (PNR)")}</dt><dd className="font-mono text-2xl font-bold">{b.airlinePnr}</dd></div>}
              <div><dt className="text-xs text-muted">{tr("Surya Travels reference")}</dt><dd className="font-mono text-lg font-semibold">{b.reference}</dd></div>
              <div><dt className="text-xs text-muted">{tr("Payment")}</dt><dd><StatusBadge status={b.paymentStatus} /></dd></div>
              {b.refund && <div><dt className="text-xs text-muted">{tr("Refund")}</dt><dd><Money paise={b.refund.amountPaise} /> <StatusBadge status={b.refund.status} /></dd></div>}
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
              {b.status === "AWAITING_PAYMENT" && <Link to={`/flights/pay/${b.id}`}><Button>{tr("Pay now")}</Button></Link>}
              {b.ticketed && <Button icon={<Download className="size-4" />} onClick={() => void act(() => downloadFlightTicket(b))}>{tr("Download e-ticket")}</Button>}
              {b.status === "CONFIRMED" && b.offer.slices.flatMap((s) => s.segments).slice(0, 4).map((g) => <Link key={g.id} to={trackLink(b.offer, g)}><Button variant="outline" icon={<Radar className="size-4" />}>{tr("Track {0}", g.flightNumber)}</Button></Link>)}
              {b.status === "CONFIRMED" && upcoming && <Button variant="ghost" loading={busy} onClick={() => void act(async () => setQuote(await api.quoteCancel(b.id)))}>{tr("Cancel booking")}</Button>}
            </div>
            {b.status === "CONFIRMED" && !b.ticketed && <Alert kind="info" className="mt-4">{tr("The airline is still issuing the e-ticket. It will appear here and by email.")}</Alert>}
            {b.freeCancelUntil && b.freeCancelUntil > r.data!.now && upcoming && <Alert kind="info" className="mt-4">{tr("Free cancellation until {0}: the full fare is refunded.", formatDateTimeIST(b.freeCancelUntil))}</Alert>}
            {b.scheduleChange && <Alert kind="warning" className="mt-4">{b.scheduleChange}</Alert>}
            {problem && <Alert kind="error" className="mt-4">{say(problem)}</Alert>}
          </div>
        </div>
      </section>
      <div className="grid gap-5 lg:grid-cols-[1fr_20rem]">
        <OfferSummary offer={b.offer} />
        <div className="space-y-5">
          <section className="card p-5 text-sm"><h2 className="mb-3 font-semibold">{tr("Passengers")}</h2><ul className="space-y-3">{b.passengers.map((p) => <li key={p.name}><p className="font-medium">{p.name}</p><p className="text-xs text-muted">{say(PAX[p.type])}{p.document && ` · ${tr("Passport {0}", p.document)}`}</p>{p.ticketNumber && <p className="font-mono text-xs">{tr("E-ticket {0}", p.ticketNumber)}</p>}</li>)}</ul></section>
          <section className="card p-5 text-sm"><PriceLines base={b.fare.basePaise} tax={b.fare.taxPaise} fee={b.fare.serviceFeePaise} extras={b.fare.servicesPaise} insurance={b.fare.insurancePaise} total={b.fare.totalPaise} /></section>
          {b.insurance && b.status === "CONFIRMED" && <div className="card p-5"><InsuranceDetails insurance={b.insurance} names={b.insurance.passengers.map((i) => b.passengers[i]!.name)} /></div>}
          <Link to="/help" className="card block p-4 text-sm font-semibold text-royal-700">{tr("Need help? Contact support with your reference")}</Link>
        </div>
      </div>
      <Modal open={!!quote} onClose={() => setQuote(null)} title={tr("Cancel this booking?")} footer={<><Button variant="outline" onClick={() => setQuote(null)}>{tr("Keep booking")}</Button><Button variant="danger" loading={busy} onClick={() => void act(async () => { await api.cancelFlight(b.id, quote!.quoteId); setQuote(null); await r.refresh(); })}>{tr("Cancel booking")}</Button></>}>
        {quote && <p className="text-sm">{tr("You paid {0}. The airline's refund for this fare is {1}. Cancelling cannot be undone.", <b>{formatINR(quote.paidPaise)}</b>, <b>{formatINR(quote.refundPaise)}</b>)}</p>}
      </Modal>
    </div>
  );
}

// ───────────── My account ─────────────
export function MyFlights() {
  useLang();
  const r = useAsync(api.myFlights, []);
  const groups = useMemo(() => {
    const now = r.data?.now ?? Date.now();
    const all = r.data?.bookings ?? [];
    const end = (b: FlightBookingView) => { const s = b.offer.slices[b.offer.slices.length - 1]!; return s.segments[s.segments.length - 1]!.arriveEpoch; };
    const over = (b: FlightBookingView) => ["CANCELLED", "FAILED", "EXPIRED"].includes(b.status);
    return [[tr("Upcoming flights"), all.filter((b) => !over(b) && end(b) > now)], [tr("Completed flights"), all.filter((b) => b.status === "CONFIRMED" && end(b) <= now)], [tr("Cancelled and not booked"), all.filter(over)]] as [string, FlightBookingView[]][];
  }, [r.data]);
  useResume(!!r.data, (what) => { const b = r.data!.bookings.find((x) => what === `ticket:${x.id}`); return b?.ticketed ? void downloadFlightTicket(b) : false; });
  if (r.loading) return <Spinner label={tr("Loading booking")} />;
  if (r.error) return <Alert kind="error">{say(r.error)}</Alert>;
  return (
    <div className="space-y-6">
      {!r.data!.bookings.length && <EmptyState title={tr("No flights yet")} action={<Link to="/flights"><Button>{tr("Search flights")}</Button></Link>} />}
      {groups.filter(([, l]) => l.length).map(([title, list]) => (
        <section key={title}>
          <h2 className="mb-3 font-semibold">{title}</h2>
          <ul className="space-y-3">{list.map((b) => (
            <li key={b.id} className="card p-4">
              <div className="mb-3 flex flex-wrap items-center gap-2 text-sm"><Link to={`/flights/booking/${b.id}`} className="font-mono font-semibold text-royal-700">{b.reference}</Link>{b.airlinePnr && <span>{tr("PNR {0}", b.airlinePnr)}</span>}<span className="ml-auto"><StatusBadge status={b.status} label={say(HEAD[b.status].title)} /></span></div>
              <div className="space-y-3">{b.offer.slices.map((s) => <SliceRow key={s.id} slice={s} />)}</div>
              <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-line pt-3 text-xs text-muted">
                <span>{b.passengers.map((p) => p.name).join(", ")}</span>
                {b.refund && <span>{tr("Refund")}: <Money paise={b.refund.amountPaise} /> · {say(b.refund.status)}</span>}
                <span className="ml-auto flex gap-3 font-semibold text-royal-700">
                  {b.status === "CONFIRMED" && <Link to={trackLink(b.offer, b.offer.slices[0]!.segments[0]!)}>{tr("Track my flight")}</Link>}
                  {b.ticketed && <button onClick={() => void downloadFlightTicket(b)}>{tr("Download e-ticket")}</button>}
                </span>
              </div>
            </li>
          ))}</ul>
        </section>
      ))}
      <SavedTravellers />
    </div>
  );
}

type Edit = Omit<api.Traveller, "id" | "passport"> & { id?: string; number: string; issuingCountry: string; expiresOn: string; keep: string | null };
function SavedTravellers(): ReactNode {
  const r = useAsync(api.listTravellers, []);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!edit) return;
    const { number, issuingCountry, expiresOn, keep, id, ...p } = edit;
    const passport = number ? { number, issuingCountry, expiresOn } : keep ? undefined : null;
    const v = flightPassengerSchema.omit({ offerPassengerId: true, travellerId: true }).safeParse({ ...p, passport });
    setErrors(v.success ? {} : Object.fromEntries(v.error.issues.map((i) => [i.path.join("."), i.message])));
    if (!v.success) return;
    setBusy(true);
    try {
      await api.saveTraveller({ ...p, ...(id ? { id } : {}), passport });
      setEdit(null);
      await r.refresh();
    } catch (x) {
      setProblem(errorMessage(x));
    } finally {
      setBusy(false);
    }
  };
  const f = edit;
  const put = (x: Partial<Edit>) => setEdit((o) => (o ? { ...o, ...x } : o));
  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-3"><h2 className="font-semibold">{tr("Saved flight passengers")}</h2><Button size="sm" variant="outline" onClick={() => { setErrors({}); setProblem(null); setEdit({ title: "mr", givenName: "", familyName: "", bornOn: "", gender: "m", nationality: "IN", number: "", issuingCountry: "IN", expiresOn: "", keep: null }); }}>{tr("Add passenger")}</Button></div>
      <p className="mb-3 text-xs text-muted">{tr("Stored encrypted. Only you can see them, and the passport number is never shown in full.")}</p>
      {r.error && <Alert kind="warning">{say(r.error)}</Alert>}
      <ul className="space-y-2">{r.data?.travellers.map((t) => (
        <li key={t.id} className="card flex flex-wrap items-center gap-3 p-3 text-sm"><span className="font-medium">{t.givenName} {t.familyName}</span>{t.passport && <span className="text-xs text-muted">{tr("Passport {0}", t.passport.masked)} · {t.passport.expiresOn}</span>}
          <span className="ml-auto flex gap-3 text-xs font-semibold"><button className="text-royal-700" onClick={() => { setErrors({}); setProblem(null); setEdit({ ...t, number: "", issuingCountry: t.passport?.issuingCountry ?? "IN", expiresOn: "", keep: t.passport?.masked ?? null }); }}>{tr("Edit")}</button><button className="text-red-700" onClick={() => { if (window.confirm(tr("Remove {0}?", `${t.givenName} ${t.familyName}`))) void api.deleteTraveller(t.id).then(() => r.refresh()); }}>{tr("Remove")}</button></span></li>
      ))}</ul>
      <Modal open={!!f} onClose={() => setEdit(null)} title={tr("Saved flight passengers")} size="lg">
        {f && (
          <form onSubmit={(e) => void save(e)} noValidate className="grid gap-4 sm:grid-cols-2">
            {problem && <Alert kind="error" className="sm:col-span-2">{say(problem)}</Alert>}
            <SelectInput label={tr("Title")} value={f.title} onChange={(e) => put({ title: e.target.value as Edit["title"] })} options={[["mr", "Mr"], ["ms", "Ms"], ["mrs", "Mrs"], ["miss", "Miss"]].map(([value, label]) => ({ value: value!, label: label! }))} />
            <SelectInput label={tr("Gender in document")} value={f.gender} onChange={(e) => put({ gender: e.target.value as "m" | "f" })} options={[{ value: "f", label: tr("Female") }, { value: "m", label: tr("Male") }]} />
            <TextInput label={tr("First and middle names")} value={f.givenName} error={errors.givenName} onChange={(e) => put({ givenName: e.target.value })} />
            <TextInput label={tr("Last name")} value={f.familyName} error={errors.familyName} onChange={(e) => put({ familyName: e.target.value })} />
            <TextInput label={tr("Date of birth")} type="date" value={f.bornOn} error={errors.bornOn} onChange={(e) => put({ bornOn: e.target.value })} />
            <CountrySelect label={tr("Nationality")} value={f.nationality} onChange={(v) => put({ nationality: v })} />
            <TextInput label={tr("Passport number")} value={f.number} error={errors["passport.number"]} hint={f.keep ? tr("Leave empty to keep {0}", f.keep) : undefined} onChange={(e) => put({ number: e.target.value.toUpperCase() })} autoComplete="off" />
            <TextInput label={tr("Passport expiry date")} type="date" value={f.expiresOn} error={errors["passport.expiresOn"]} onChange={(e) => put({ expiresOn: e.target.value })} />
            <CountrySelect label={tr("Issued by")} value={f.issuingCountry} onChange={(v) => put({ issuingCountry: v })} />
            <Field label=""><Button type="submit" loading={busy} className="mt-1">{tr("Save")}</Button></Field>
          </form>
        )}
      </Modal>
    </section>
  );
}
