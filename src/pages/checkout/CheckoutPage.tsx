import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import { ArrowRight, Bus, Clock, Tag, Train } from "lucide-react";
import { Alert, Button, DemoBadge, EmptyState } from "@/components/common/ui";
import { PassengerForm, validatePassengers } from "@/components/booking/PassengerForm";
import { FareSummary } from "@/components/booking/FareSummary";
import { blankIdProof, idProofPayload, IdProofFields, validateIdProof } from "@/components/booking/IdProofFields";
import { InsurancePicker } from "@/components/booking/InsurancePicker";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useCountdown, formatCountdown } from "@/hooks/useCountdown";
import { useAsync } from "@/hooks/useAsync";
import { ApiError, customerApi, errorMessage, publicApi } from "@/services/api";
import { addSavedPassenger, useMasterList } from "@/services/savedPassengers";
import { newPeople } from "@/utils/masterList";
import { doc, getDoc } from "@/services/store";
import { db } from "@/services/store";
import { useAuth } from "@/contexts/AuthContext";
import { clearDraft, loadDraft, saveDraft, type BusDraft, type Draft, type TrainDraft } from "@/utils/draft";
import { BERTH_RULE_LABELS, berthRulesFor, formatDateIST,getCity, getStation, isHeldQuota, MASTER_LIST_MAX, QUOTA_NAMES, quotaPassengerError, TRAIN_CLASS_NAMES, type BerthRule, type CancellationSlab, type FareBreakdown, type MasterPerson, type Quota } from "@shared";
import { sayDuration, mark, say, tr, useLang } from "@/i18n";

interface QuoteResponse {
  fare: FareBreakdown;
  coupon: { code: string; ok: boolean; reason?: string } | null;
}

export function CheckoutPage() {
  useLang();
  const { bookingType } = useParams();
  const mode = bookingType === "bus" ? "bus" : bookingType === "train" ? "train" : null;
  useDocumentTitle(tr("Review & checkout"));
  if (!mode) return <Navigate to="/" replace />;
  return <Checkout mode={mode} />;
}

function Checkout({ mode }: { mode: "train" | "bus" }) {
  useLang();
  const navigate = useNavigate();
  const [draft, setDraft] = useState<Draft | null>(() => loadDraft(mode));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [couponInput, setCouponInput] = useState("");
  const [coupon, setCoupon] = useState<string | null>(null);
  const [couponMsg, setCouponMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [quote, setQuote] = useState<FareBreakdown | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  // Changes when the insurance offer has to be loaded again.
  const [offerKey, setOfferKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const { data: config } = useAsync(() => publicApi<{ cancellation: Record<"train" | "bus", CancellationSlab[]>; paymentMode: string; booking?: { requireIdProof: boolean; alternateTrain?: boolean; alternateMaxHours?: number }; quotas?: { code: Quota; maxPassengers: number }[] }>("getConfig"), []);

  const holdLeft = useCountdown(draft?.mode === "bus" ? draft.holdExpiresAt : null);
  const holdExpired = draft?.mode === "bus" && holdLeft === 0;

  const quoteInput = useMemo(() => {
    if (!draft) return null;
    return draft.mode === "train"
      ? { mode: "train", trainId: draft.trainId, classCode: draft.classCode, quota: draft.quota ?? "GN", date: draft.date, from: draft.from, to: draft.to, passengers: draft.passengers.map((p) => ({ age: Number(p.age) || 1, ...(p.gender ? { gender: p.gender } : {}) })), insurance: draft.insurance ?? null }
      : { mode: "bus", busId: draft.busId, seatIds: draft.seats.map((s) => s.id), quota: draft.quota ?? "GN", boardingPointId: draft.boarding.id, droppingPointId: draft.dropping.id, ...(draft.insurance ? { passengers: draft.passengers.map((p) => ({ age: Number(p.age) || 1 })), insurance: draft.insurance } : {}) };
    // Re-quote only when ages, genders (concessions), seats or insurance change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.mode, draft && JSON.stringify(draft.mode === "train" ? draft.passengers.map((p) => [p.age, p.gender]) : [draft.seats, draft.insurance && draft.passengers.map((p) => p.age)]), draft?.insurance?.companyId, draft?.insurance?.premiumPaise]);

  const runQuote = useCallback(
    async (code: string | null) => {
      if (!quoteInput) return null;
      const r = await customerApi<QuoteResponse>("quoteBooking", { ...quoteInput, couponCode: code });
      setQuote(r.fare);
      setQuoteError(null);
      return r;
    },
    [quoteInput],
  );

  useEffect(() => {
    runQuote(coupon).catch((e) => {
      setQuoteError(errorMessage(e));
      setOfferKey((k) => k + 1);
    });
  }, [runQuote, coupon]);

  // Prefill the contact mobile from the customer's own profile (read allowed only for the owner).
  const { user } = useAuth();
  const needsPhone = !!draft && !draft.contact.phone;
  useEffect(() => {
    if (!user || !needsPhone) return;
    getDoc(doc(db, "users", user.uid))
      .then((s) => {
        const phone = s.data()?.phone as string | undefined;
        if (phone) setDraft((d) => {
          if (!d || d.contact.phone) return d;
          const next = { ...d, contact: { ...d.contact, phone } } as Draft;
          saveDraft(next);
          return next;
        });
      })
      .catch(() => undefined);
  }, [user, needsPhone]);

  // Photo ID: filled in from the master list for the passenger who will carry it, and changed with them until it is typed by hand.
  const masterList = useMasterList();
  const [saveNew, setSaveNew] = useState(false);
  const carrier = draft?.passengers.find((p) => Number(p.age) >= 12)?.savedId;
  useEffect(() => {
    setDraft((d) => {
      if (!d || masterList.loading || d.idFrom === carrier) return d;
      const empty = !d.idProof?.type && !d.idProof?.last4;
      const known = masterList.people.find((p) => p.id === carrier)?.idProof;
      if ((!empty && !d.idFrom) || (empty && !known)) return d;
      const next = { ...d, idProof: known ?? blankIdProof(), idFrom: known ? carrier : undefined } as Draft;
      saveDraft(next);
      return next;
    });
  }, [carrier, masterList]);

  if (!draft) {
    return (
      <div className="container-page py-10">
        <EmptyState icon={mode === "train" ? <Train className="size-6" /> : <Bus className="size-6" />} title={tr("Nothing to check out")} action={<Link to={mode === "train" ? "/trains" : "/buses"} className="text-sm font-semibold text-royal-700">{tr("Start a new search")}</Link>}>
          {tr("Your booking session has ended. Please search again.")}
        </EmptyState>
      </div>
    );
  }

  const update = (patch: Partial<Draft>) => {
    const next = { ...draft, ...patch } as Draft;
    setDraft(next);
    saveDraft(next);
  };

  const applyCoupon = async () => {
    const code = couponInput.trim().toUpperCase();
    if (!code) return;
    try {
      const r = await runQuote(code);
      if (r?.coupon?.ok) {
        setCoupon(code);
        setCouponMsg({ ok: true, text: tr("Coupon {0} applied.", code) });
      } else {
        setCoupon(null);
        setCouponMsg({ ok: false, text: r?.coupon?.reason ?? mark("This coupon is not valid.") });
        await runQuote(null);
      }
    } catch (e) {
      setCouponMsg({ ok: false, text: errorMessage(e) });
    }
  };

  const idRequired = config?.booking?.requireIdProof ?? true;
  const idProof = draft.idProof ?? blankIdProof();
  const lead = draft.passengers.find((p) => Number(p.age) >= 12);
  const quota: Quota = draft.quota ?? "GN";
  const noRefund = draft.mode === "train" && (quota === "TQ" || quota === "PT");
  const maxPassengers = config?.quotas?.find((q) => q.code === quota)?.maxPassengers ?? 6;
  // These quotas sell confirmed berths only, so "book anyway" doesn't apply.
  const rules = draft.mode === "train" ? berthRulesFor(draft.classCode).filter((r) => r !== "NONE" || !isHeldQuota(quota)) : [];
  const berthRule: BerthRule = draft.mode === "train" && draft.berthRule && rules.includes(draft.berthRule) ? draft.berthRule : (rules[0] ?? "NONE");

  const offerAlternate = draft.mode === "train" && !!draft.waitlisted && quota === "GN" && berthRule === "NONE" && !!config?.booking?.alternateTrain;

  const unsaved = masterList.uid && !masterList.loading && !masterList.error ? newPeople(draft.passengers, masterList.people).slice(0, MASTER_LIST_MAX - masterList.people.length) : [];

  const submit = async () => {
    setSubmitError(null);
    const paxErrs = validatePassengers(draft.passengers, draft.contact, { ladiesSeats: draft.mode === "bus" ? draft.seats.filter((s) => s.ladies).map((s) => s.id) : [] });
    const errs = { ...paxErrs, ...validateIdProof(idProof, idRequired) };
    setErrors(errs);
    if (Object.keys(errs).length) {
      // The error marks appear with the next render.
      requestAnimationFrame(() => document.querySelector<HTMLElement>("[aria-invalid='true']")?.focus());
      return;
    }
    const wrong = quotaPassengerError(quota, draft.passengers.map((p) => ({ age: Number(p.age), gender: p.gender })), maxPassengers);
    if (wrong) return setSubmitError(wrong);
    if (quota === "PT" && !quote) return setSubmitError(mark("Wait for the current fare to load, then try again."));
    if (!accepted) {
      setSubmitError(mark("Please accept the terms and cancellation policy to continue."));
      return;
    }
    setSubmitting(true);
    try {
      const payload =
        draft.mode === "train"
          ? { mode: "train", trainId: draft.trainId, date: draft.date, from: draft.from, to: draft.to, classCode: draft.classCode, quota: draft.quota ?? "GN", passengers: draft.passengers.map(({ savedId: _, ...p }) => ({ ...p, age: Number(p.age) })), berthRule, ...(offerAlternate && draft.alternateOk ? { alternateOk: true } : {}), ...(quote ? { quotedTotalPaise: quote.totalPaise } : {}), idProof: idProofPayload(idProof), insurance: draft.insurance ?? null, contact: draft.contact, couponCode: coupon, idempotencyKey: draft.idempotencyKey }
          : { mode: "bus", holdId: draft.holdId, quota: draft.quota ?? "GN", boardingPointId: draft.boarding.id, droppingPointId: draft.dropping.id, passengers: draft.passengers.map((p) => ({ name: p.name, age: Number(p.age), gender: p.gender, seatId: p.seatId })), idProof: idProofPayload(idProof), insurance: draft.insurance ?? null, contact: draft.contact, couponCode: coupon, idempotencyKey: draft.idempotencyKey };
      const res = await customerApi<{ bookingId: string }>("createBooking", payload);
      // A list that can't be saved never holds up the booking.
      if (saveNew) for (const p of unsaved) await addSavedPassenger(masterList.uid!, { name: p.name.trim(), age: Number(p.age), gender: p.gender, berthPreference: p.berthPreference as MasterPerson["berthPreference"], nationality: p.nationality }).catch(() => undefined);
      clearDraft(draft.mode);
      navigate(`/payment/${res.bookingId}`, { replace: true });
    } catch (e) {
      setSubmitError(errorMessage(e));
      setOfferKey((k) => k + 1);
      // A Premium Tatkal fare may have gone up since it was shown: load the new one.
      if (quota === "PT") void runQuote(coupon).catch(() => undefined);
      if (e instanceof ApiError && Object.keys(e.fields).length) setErrors(e.fields);
    } finally {
      setSubmitting(false);
    }
  };

  const slabs = config?.cancellation?.[draft.mode] ?? [];

  return (
    <div className="container-page py-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{tr("Review your booking")}</h1>
          <p className="text-sm text-muted">{tr("Check passenger details, apply a coupon and continue to payment.")}</p>
        </div>
        {draft.mode === "bus" && (
          <div className={holdExpired ? "rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700" : "rounded-lg bg-sun-50 px-3 py-2 text-sm font-semibold text-amber-900"} role="timer" aria-live="polite">
            <Clock className="mr-1 inline size-4" />
            {holdExpired ? tr("Seat hold expired") : tr("Seats held for {0}", formatCountdown(holdLeft))}
          </div>
        )}
      </div>
      {holdExpired && (
        <Alert kind="error" className="mb-4" title={tr("Your seat hold has expired")}>
          {tr("The seats may now be booked by someone else. {0}. Your reservation has been released, and nothing was charged.", <Link className="font-semibold underline" to={`/buses/${(draft as BusDraft).busId}/seats?date=${draft.date}${(draft as BusDraft).quota === "TQ" ? "&quota=TQ" : ""}`}>{(draft as BusDraft).quota === "TQ" ? tr("Request Tatkal seats again") : tr("Select seats again")}</Link>)}
        </Alert>
      )}
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-6">
          <JourneySummary draft={draft} />
          <section className="card p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-semibold">{tr("Passengers")}</h2>
              {draft.mode === "train" && <Link to={`/trains/${draft.trainId}?from=${draft.from}&to=${draft.to}&date=${draft.date}&class=${draft.classCode}${quota !== "GN" ? `&quota=${quota}` : ""}`} className="text-sm font-semibold text-royal-700 hover:underline">{tr("Change class")}</Link>}
            </div>
            <PassengerForm
              rows={draft.passengers}
              date={draft.date}
              list={masterList}
              onChange={(rows) => update({ passengers: rows } as Partial<TrainDraft>)}
              contact={draft.contact}
              onContactChange={(c) => update({ contact: c })}
              errors={errors}
              mode={draft.mode}
              max={maxPassengers}
              fixedCount={draft.mode === "bus"}
              cls={draft.mode === "train" ? draft.classCode : undefined}
              ladiesSeats={draft.mode === "bus" ? draft.seats.filter((s) => s.ladies).map((s) => s.id) : []}
            />
            {unsaved.length > 0 && (
              <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-lg bg-canvas p-3 text-sm">
                <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-royal-600" checked={saveNew} onChange={(e) => setSaveNew(e.target.checked)} />
                <span className="min-w-0 break-words">{tr("Save {0} to my master list for next time", unsaved.map((p) => p.name.trim()).join(", "))}</span>
              </label>
            )}
            <div className="mt-4">
              <IdProofFields value={idProof} onChange={(v) => update({ idProof: v, idFrom: undefined })} errors={errors} required={idRequired} holder={lead?.name?.trim() || tr("one passenger aged 12 or over")} />
            </div>
          </section>
          {draft.mode === "train" && (
            <section className="card p-5">
              <h2 className="font-semibold">{tr("Booking condition")}</h2>
              <p className="mt-1 text-sm text-muted">{tr("We try to meet every preference and keep you in one coach. If you must have something, choose it here: when it can't be met, nothing is booked and you pay nothing.")}</p>
              <div className="mt-3 grid gap-2" role="radiogroup" aria-label={tr("Booking condition")}>
                {rules.map((r) => (
                  <label key={r} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-line px-3 py-2 text-sm has-[:checked]:border-royal-600 has-[:checked]:bg-royal-50/50">
                    <input type="radio" name="berth-rule" className="size-4 accent-royal-600" checked={berthRule === r} onChange={() => update({ berthRule: r } as Partial<TrainDraft>)} />
                    {say(BERTH_RULE_LABELS[r])}
                  </label>
                ))}
              </div>
              {offerAlternate && (
                <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-lg bg-canvas p-3 text-sm">
                  <input type="checkbox" className="mt-0.5 size-4 accent-royal-600" checked={!!draft.alternateOk} onChange={(e) => update({ alternateOk: e.target.checked } as Partial<TrainDraft>)} />
                  <span>
                    <b>{tr("Move me to another train if I'm still waitlisted.")}</b>
                    <span className="mt-1 block text-muted">{tr("If everyone on this ticket is still waitlisted when the chart is prepared, we book confirmed berths on another Surya train instead of cancelling. It goes between the same stations in the same class and leaves up to {0} hours later. You pay nothing more, and a lower fare on that train is not refunded. The normal cancellation charges then apply. You can change your mind until the chart is prepared.", config?.booking?.alternateMaxHours ?? 12)}</span>
                  </span>
                </label>
              )}
            </section>
          )}
          <InsurancePicker key={offerKey} mode={draft.mode} value={draft.insurance ?? null} onChange={(insurance) => update({ insurance })} />
          <section className="card p-5">
            <h2 className="font-semibold">{tr("Cancellation policy")}</h2>
            {!noRefund && <p className="mt-1 text-sm text-muted">{tr("Refunds are calculated on the base fare (after discounts). Convenience fee and GST are non-refundable.{0}", draft.mode === "train" ? tr(" A per-passenger class charge also applies.") : "")}</p>}
            {noRefund && <Alert kind="warning" className="mt-3">{tr("Confirmed {0} tickets are not refundable.", say(QUOTA_NAMES[quota]))}</Alert>}
            {!noRefund && <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {[...slabs].sort((a, b) => b.hoursBefore - a.hoursBefore).map((s, i, arr) => (
                <li key={s.hoursBefore} className="rounded-lg bg-canvas px-3 py-2 text-sm">
                  <span className="font-medium">{tr("{0} before departure", s.hoursBefore === 0 ? tr("Less than {0}h", arr[i - 1]?.hoursBefore ?? 0) : i === 0 ? tr("{0}h or more", s.hoursBefore) : tr("{0}–{1}h", s.hoursBefore, arr[i - 1]!.hoursBefore))}</span>
                  <span className="float-right font-semibold">{tr("{0}% refund", s.refundPercent)}</span>
                </li>
              ))}
            </ul>}
          </section>
        </div>
        <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          <div className="card p-5">
            <FareSummary fare={quote} note={tr("All amounts are calculated by Surya Travels servers.")} />
            {quoteError && <Alert kind="error" className="mt-3">{quoteError}</Alert>}
            <div className="mt-4 border-t border-line pt-4">
              <label htmlFor="coupon" className="label flex items-center gap-1"><Tag className="size-3.5" />{" "}{tr("Coupon code")}</label>
              <div className="flex gap-2">
                <input id="coupon" className="input uppercase" value={couponInput} onChange={(e) => setCouponInput(e.target.value)} placeholder={tr("e.g. WELCOME10")} maxLength={20} />
                {coupon ? (
                  <Button variant="outline" onClick={() => { setCoupon(null); setCouponInput(""); setCouponMsg(null); }}>{tr("Remove")}</Button>
                ) : (
                  <Button variant="outline" onClick={applyCoupon} disabled={!couponInput.trim()}>{tr("Apply")}</Button>
                )}
              </div>
              {couponMsg && <p className={couponMsg.ok ? "mt-1 text-xs font-medium text-green-700" : "mt-1 text-xs text-red-600"} role="status">{say(couponMsg.text)}</p>}
            </div>
            <label className="mt-4 flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 accent-royal-600" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
              <span>{tr("I agree to the {0} and {1}{2}.", <Link to="/policies/terms" target="_blank" className="font-semibold text-royal-700">{tr("terms & conditions")}</Link>, <Link to="/policies/cancellation" target="_blank" className="font-semibold text-royal-700">{tr("cancellation policy")}</Link>, draft.isDemo ? tr(", and understand this is a demo booking that is not valid for travel") : "")}</span>
            </label>
            {submitError && <Alert kind="error" className="mt-3">{submitError}</Alert>}
            <Button block size="lg" className="mt-4" onClick={submit} loading={submitting} disabled={holdExpired || !quote} icon={<ArrowRight className="size-4" />}>
              {tr("Continue to payment")}
            </Button>
          </div>
        </aside>
      </div>
    </div>
  );
}

function JourneySummary({ draft }: { draft: Draft }) {
  useLang();
  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">{draft.mode === "train" ? <Train className="size-4 text-muted" /> : <Bus className="size-4 text-muted" />}{" "}{tr("Journey")}</h2>
        {draft.isDemo && <DemoBadge label={tr("Demo booking")} />}
      </div>
      {draft.mode === "train" ? (
        <div className="mt-3 grid gap-1 text-sm">
          <p className="font-semibold">{draft.trainNumber} · {draft.trainName}</p>
          <p>{getStation(draft.from)?.name} ({draft.from}) <b>{draft.departure}</b> → {getStation(draft.to)?.name} ({draft.to}) <b>{draft.arrival}</b></p>
          <p className="text-muted">{tr("{0} · {1} · {2} ({3}) · {4} quota · {5}", formatDateIST(draft.date), sayDuration(draft.durationMin), draft.classCode, say(TRAIN_CLASS_NAMES[draft.classCode]), say(QUOTA_NAMES[draft.quota ?? "GN"]), draft.availabilityLabel)}</p>
        </div>
      ) : (
        <div className="mt-3 grid gap-1 text-sm">
          <p className="font-semibold">{draft.operatorName} · {draft.busName}</p>
          <p>{getCity(draft.fromCityId)?.name} <b>{draft.departure}</b> → {getCity(draft.toCityId)?.name} <b>{draft.arrival}</b></p>
          <p className="text-muted">{tr("{0} · {1} · Seats {2}{3}", formatDateIST(draft.date), sayDuration(draft.durationMin), draft.seats.map((s) => s.id).join(", "), draft.quota === "TQ" ? tr(" · Tatkal quota") : "")}</p>
          <p className="text-muted">{tr("Boarding: {0} · {1} — Dropping: {2} · {3}", draft.boarding.time, draft.boarding.name, draft.dropping.time, draft.dropping.name)}</p>
        </div>
      )}
    </section>
  );
}
