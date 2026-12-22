import { useEffect, useState } from "react";
import { ArrowLeftRight, CheckCircle2, FileQuestion, MapPin } from "lucide-react";
import { Alert, Button, Modal, SelectInput, Spinner, StatusBadge, TextInput } from "@/components/common/ui";
import { IdProofFields, blankIdProof, idProofPayload, validateIdProof, type IdProofInput } from "@/components/booking/IdProofFields";
import { travelling } from "@/components/booking/CancelPassengers";
import { useAsync } from "@/hooks/useAsync";
import { customerApi, errorMessage, publicApi } from "@/services/api";
import type { Booking } from "@/services/bookings";
import { GENDER_LABEL } from "@/utils/bookingText";
import {
  canTransferQuota, CLAIM_REASON_LABELS, FAMILY_RELATION_LABELS, FAMILY_RELATIONS, formatDateIST, formatINR, isAfterChart, nameSchema,
  type BoardingPoint, type ClaimReason, type FamilyRelation,
} from "@shared";
import { mark, say, tr, useLang } from "@/i18n";

interface TicketRules { requireIdProof: boolean; boardingChange: boolean; ticketTransfer: boolean; transferHoursBefore: number; refundClaims: boolean; claimWindowDays: number; alternateTrain?: boolean; alternateMaxHours?: number }
type Open = "boarding" | "transfer" | "claim" | null;
interface DialogProps { booking: Booking; onClose: () => void }

/** What a customer can still change on a confirmed train ticket, and the state of their latest refund claim. */
export function TicketChanges({ booking: b }: { booking: Booking }) {
  useLang();
  const { data } = useAsync(() => publicApi<{ booking: TicketRules }>("getConfig"), []);
  const [open, setOpen] = useState<Open>(null);
  const rules = data?.booking;
  const now = Date.now();
  const active = b.mode === "train" && b.status === "CONFIRMED" && !!rules;
  const waiting = b.claim?.status === "PENDING";
  const canBoard = active && rules.boardingChange && !waiting && !b.chartPrepared && !isAfterChart(b.journey.departureEpoch, now);
  const canTransfer = active && rules.ticketTransfer && !waiting && !b.transfer && canTransferQuota(b.journey.quota) && b.journey.departureEpoch - now >= rules.transferHoursBefore * 3_600_000 && b.passengers.some((p) => p.allocation?.status === "CNF");
  const canClaim = active && rules.refundClaims && !waiting && !!b.payment && now <= b.journey.arrivalEpoch + rules.claimWindowDays * 86_400_000;
  const canMove = active && (b.journey.quota ?? "GN") === "GN" && !b.chartPrepared && !isAfterChart(b.journey.departureEpoch, now) && b.passengers.some((p) => p.allocation?.status === "WL") && (!!rules.alternateTrain || !!b.alternateOk);
  const close = () => setOpen(null);
  return (
    <>
      {canMove && <AlternateChoice booking={b} hours={rules.alternateMaxHours ?? 12} />}
      {b.claim && <ClaimStatus booking={b} />}
      {(canBoard || canTransfer || canClaim) && (
        <section className="card mb-4 p-4" aria-labelledby="changes-h">
          <h2 id="changes-h" className="text-sm font-semibold">{tr("Change this ticket")}</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {canBoard && <Button size="sm" variant="outline" icon={<MapPin className="size-4" />} onClick={() => setOpen("boarding")}>{tr("Change boarding station")}</Button>}
            {canTransfer && <Button size="sm" variant="outline" icon={<ArrowLeftRight className="size-4" />} onClick={() => setOpen("transfer")}>{tr("Transfer to family")}</Button>}
            {canClaim && <Button size="sm" variant="outline" icon={<FileQuestion className="size-4" />} onClick={() => setOpen("claim")}>{tr("Claim a refund")}</Button>}
          </div>
        </section>
      )}
      {open === "boarding" && <BoardingDialog booking={b} onClose={close} />}
      {open === "transfer" && <TransferDialog booking={b} onClose={close} hours={rules!.transferHoursBefore} idRequired={rules!.requireIdProof} />}
      {open === "claim" && <ClaimDialog booking={b} onClose={close} />}
    </>
  );
}

/** Agreeing, or no longer agreeing, to be moved to another train if everyone is still waitlisted at chart time. */
function AlternateChoice({ booking: b, hours }: { booking: Booking; hours: number }) {
  useLang();
  const [agree, setAgree] = useState(!!b.alternateOk);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setAgree(!!b.alternateOk), [b.alternateOk]);
  const change = async (next: boolean) => {
    setBusy(true);
    setProblem(null);
    try {
      setAgree((await customerApi<{ agree: boolean }>("setAlternateConsent", { bookingId: b.id, agree: next })).agree);
    } catch (e) {
      setProblem(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card mb-4 p-4">
      <label className="flex cursor-pointer items-start gap-3 text-sm">
        <input type="checkbox" className="mt-0.5 size-4 accent-royal-600" checked={agree} disabled={busy} onChange={(e) => void change(e.target.checked)} />
        <span><b>{tr("Move me to another train if I'm still waitlisted.")}</b> <span className="text-muted">{tr("Instead of cancelling this ticket when the chart is prepared, we book confirmed berths for everyone on another Surya train between the same stations, in the same class, leaving up to {0} hours later. You pay nothing more, and a lower fare on that train is not refunded.", hours)}</span></span>
      </label>
      {problem && <Alert kind="error" className="mt-3">{problem}</Alert>}
    </section>
  );
}

function Done({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-center" role="status">
      <CheckCircle2 className="mx-auto size-10 text-green-600" aria-hidden />
      <p className="mt-2 text-sm">{children}</p>
    </div>
  );
}

// ───────── boarding station ─────────

function BoardingDialog({ booking: b, onClose }: DialogProps) {
  useLang();
  const { data, loading, error } = useAsync(() => customerApi<{ allowed: boolean; reason: string | null; current: string | null; stations: BoardingPoint[] }>("getBoardingOptions", { bookingId: b.id }), [b.id]);
  const [station, setStation] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<BoardingPoint | null>(null);
  const chosen = station || data?.current || "";
  const save = async () => {
    setBusy(true);
    setProblem(null);
    try {
      setDone((await customerApi<{ boarding: BoardingPoint }>("changeBoarding", { bookingId: b.id, station: chosen })).boarding);
    } catch (e) {
      setProblem(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Change boarding station")}
      footer={done ? <Button onClick={onClose}>{tr("Close")}</Button> : <><Button variant="outline" onClick={onClose}>{tr("Cancel")}</Button><Button onClick={save} loading={busy} disabled={!data?.allowed || chosen === data.current}>{tr("Save boarding station")}</Button></>}
    >
      {done ? (
        <Done>{tr("Board at {0} on {1} at {2}. Your ticket here is updated, and we will email it to you.", <b>{done.name} ({done.code})</b>, formatDateIST(done.date), <b>{done.departure}</b>)}</Done>
      ) : loading ? <Spinner label={tr("Loading stations")} /> : error ? <Alert kind="error">{error}</Alert> : !data?.allowed ? (
        <Alert kind="warning">{data?.reason}</Alert>
      ) : (
        <div className="space-y-4 text-sm">
          <p>{tr("Your berth and fare stay the same. If you cancel later, the refund still depends on the departure time from {0}.", b.journey.fromName)}</p>
          {data.stations.length < 2 && <Alert kind="info">{tr("This train has no other boarding station on your journey.")}</Alert>}
          <fieldset>
            <legend className="label">{tr("Board at")}</legend>
            <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-lg border border-line">
              {data.stations.map((s) => (
                <li key={s.code}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2">
                    <input type="radio" name="boarding" className="size-4 accent-royal-600" checked={chosen === s.code} onChange={() => setStation(s.code)} />
                    <span className="min-w-0 flex-1"><span className="font-medium">{s.name}</span> <span className="text-xs text-muted">({s.code})</span>{s.code === data.current && <span className="ml-1 text-xs text-muted">{tr("· current")}</span>}</span>
                    <span className="shrink-0 text-right text-xs tabular-nums"><b className="text-sm">{s.departure}</b><br />{formatDateIST(s.date)}</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          {problem && <Alert kind="error">{problem}</Alert>}
        </div>
      )}
    </Modal>
  );
}

// ───────── transfer to family ─────────

interface NewPassenger { name: string; age: string; gender: string; relation: string }
const blank = (): NewPassenger => ({ name: "", age: "", gender: "", relation: "" });
const pick = (o: Record<string, string>) => [{ value: "", label: tr("Select") }, ...Object.entries(o).map(([value, label]) => ({ value, label: say(label) }))];

function TransferDialog({ booking: b, onClose, hours, idRequired }: DialogProps & { hours: number; idRequired: boolean }) {
  useLang();
  const confirmed = travelling(b).filter((i) => b.passengers[i]!.allocation?.status === "CNF");
  const [rows, setRows] = useState<Record<number, NewPassenger>>(confirmed.length === 1 ? { [confirmed[0]!]: blank() } : {});
  const [id, setId] = useState<IdProofInput>(blankIdProof);
  const [family, setFamily] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const chosen = Object.keys(rows).map(Number);
  const set = (i: number, v: Partial<NewPassenger>) => setRows((r) => ({ ...r, [i]: { ...r[i]!, ...v } }));

  // The photo ID has to be given again when the passenger it belonged to no longer travels.
  const needsId = !b.idProof || chosen.includes(b.idProof.passenger);
  const lead = travelling(b).find((i) => Number(rows[i] ? rows[i].age : b.passengers[i]!.age) >= 12);
  const holder = lead === undefined ? tr("one passenger aged 12 or over") : (rows[lead] ? rows[lead].name.trim() : b.passengers[lead]!.name) || tr("the new passenger");

  const save = async () => {
    const errs: Record<string, string> = needsId ? validateIdProof(id, idRequired) : {};
    for (const i of chosen) {
      const r = rows[i]!;
      const name = nameSchema.safeParse(r.name);
      if (!name.success) errs[`${i}.name`] = name.error.issues[0]!.message;
      if (!(Number(r.age) >= 5 && Number(r.age) <= 120)) errs[`${i}.age`] = mark("Enter an age from 5 to 120");
      if (!r.gender) errs[`${i}.gender`] = mark("Select a gender");
      if (!r.relation) errs[`${i}.relation`] = mark("Choose how they are related");
    }
    if (!family) errs.family = mark("Confirm that the new passengers are family members");
    setErrors(errs);
    if (!chosen.length || Object.keys(errs).length) return;
    setBusy(true);
    setProblem(null);
    try {
      await customerApi("transferTicket", {
        bookingId: b.id,
        passengers: chosen.map((i) => ({ index: i, name: rows[i]!.name.trim(), age: Number(rows[i]!.age), gender: rows[i]!.gender, relation: rows[i]!.relation as FamilyRelation })),
        ...(needsId ? { idProof: idProofPayload(id) } : {}),
        declaration: true,
      });
      setDone(true);
    } catch (e) {
      setProblem(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Transfer to a family member")}
      footer={done ? <Button onClick={onClose}>{tr("Close")}</Button> : <><Button variant="outline" onClick={onClose}>{tr("Keep as it is")}</Button><Button onClick={save} loading={busy} disabled={!chosen.length}>{tr("Transfer ticket")}</Button></>}
    >
      {done ? (
        <Done>{tr("The ticket has been transferred. Your ticket here is updated, and we will email it to {0}.", b.contact.email)}</Done>
      ) : (
        <div className="space-y-4 text-sm">
          <Alert kind="warning">{tr("A ticket can be transferred only {0}, until {1} hours before departure, and this can't be undone. The berth and fare stay the same.", <b>{tr("once")}</b>, hours)}</Alert>
          <fieldset disabled={busy}>
            <legend className="label">{tr("Who is not travelling?")}</legend>
            <ul className="divide-y divide-line rounded-lg border border-line">
              {confirmed.map((i) => (
                <li key={i} className="px-3 py-2">
                  <label className="flex min-h-7 cursor-pointer items-center gap-3">
                    <input type="checkbox" className="size-4 accent-royal-600" checked={!!rows[i]} onChange={(e) => setRows((r) => { const n = { ...r }; if (e.target.checked) n[i] = blank(); else delete n[i]; return n; })} />
                    <span className="min-w-0 flex-1 truncate font-medium">{b.passengers[i]!.name} <span className="font-normal text-muted">({b.passengers[i]!.age})</span></span>
                    <span className="shrink-0 text-xs text-muted">{b.passengers[i]!.allocation?.label}</span>
                  </label>
                  {rows[i] && (
                    <div className="mt-3 grid gap-3 pb-2 sm:grid-cols-2">
                      <div className="sm:col-span-2"><TextInput label={tr("New passenger's name (as on their photo ID)")} value={rows[i].name} error={errors[`${i}.name`]} onChange={(e) => set(i, { name: e.target.value })} /></div>
                      <TextInput label={tr("Age")} type="number" inputMode="numeric" min={5} max={120} value={rows[i].age} error={errors[`${i}.age`]} onChange={(e) => set(i, { age: e.target.value })} />
                      <SelectInput label={tr("Gender")} value={rows[i].gender} error={errors[`${i}.gender`]} options={pick(GENDER_LABEL)} onChange={(e) => set(i, { gender: e.target.value })} />
                      <div className="sm:col-span-2"><SelectInput label={tr("Related to {0} as", b.passengers[i]!.name)} value={rows[i].relation} error={errors[`${i}.relation`]} options={pick(Object.fromEntries(FAMILY_RELATIONS.map((r) => [r, FAMILY_RELATION_LABELS[r]])))} onChange={(e) => set(i, { relation: e.target.value })} /></div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </fieldset>
          {chosen.length > 0 && needsId && <IdProofFields value={id} onChange={setId} errors={errors} holder={holder} required={idRequired} />}
          <div>
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5 size-4 accent-royal-600" checked={family} onChange={(e) => setFamily(e.target.checked)} />
              <span>{tr("The new passengers are close family of the people they replace. Staff may ask for proof on board.")}</span>
            </label>
            {errors.family && <p className="mt-1 text-xs text-red-600" role="alert">{say(errors.family)}</p>}
          </div>
          {problem && <Alert kind="error">{problem}</Alert>}
        </div>
      )}
    </Modal>
  );
}

// ───────── refund claims ─────────

function ClaimStatus({ booking: b }: { booking: Booking }) {
  useLang();
  const c = b.claim!;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (c.status === "WITHDRAWN" || c.status === "CLOSED") return null;
  const withdraw = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await customerApi("withdrawRefundClaim", { bookingId: b.id });
    } catch (e) {
      setProblem(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card mb-4 p-4 text-sm" aria-labelledby="claim-h">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="claim-h" className="font-semibold">{tr("Refund claim")}</h2>
        <StatusBadge status={c.status} label={c.status === "PENDING" ? tr("Being checked") : c.status === "APPROVED" ? tr("Approved") : tr("Not approved")} />
      </div>
      <p className="mt-1 text-muted">{say(CLAIM_REASON_LABELS[c.reason])} · {c.passengers.map((i) => b.passengers[i]?.name).filter(Boolean).join(", ")}</p>
      {c.status === "APPROVED" && <p className="mt-2">{tr("A refund of {0} has been approved.", <b>{formatINR(c.refundPaise ?? 0)}</b>)}</p>}
      {c.note && <p className="mt-2">{tr("Message from Surya Travels: {0}", c.note)}</p>}
      {c.status === "PENDING" && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button size="sm" variant="outline" loading={busy} onClick={withdraw}>{tr("Withdraw claim")}</Button>
          {c.reason !== "TRAIN_CANCELLED" && <span className="text-xs text-muted">{tr("Your ticket stays valid until the claim is approved.")}</span>}
        </div>
      )}
      {problem && <Alert kind="error" className="mt-3">{problem}</Alert>}
    </section>
  );
}

function ClaimDialog({ booking: b, onClose }: DialogProps) {
  useLang();
  const { data, loading, error } = useAsync(() => customerApi<{ allowed: boolean; reason: string | null; reasons: { reason: ClaimReason; blocked: string | null }[] }>("getClaimOptions", { bookingId: b.id }), [b.id]);
  const everyone = travelling(b);
  const [reason, setReason] = useState<ClaimReason | "">("");
  const [who, setWho] = useState<number[]>(everyone);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  useEffect(() => {
    const open = data?.reasons.filter((r) => !r.blocked) ?? [];
    if (open.length === 1) setReason(open[0]!.reason);
  }, [data]);
  const send = async () => {
    if (!who.length) return setProblem(mark("Select the passengers who did not travel."));
    if (details.trim().length < 10) return setProblem(mark("Tell us what happened, in at least 10 characters."));
    setBusy(true);
    setProblem(null);
    try {
      await customerApi("fileRefundClaim", { bookingId: b.id, reason, details: details.trim(), ...(reason === "TRAIN_CANCELLED" || who.length === everyone.length ? {} : { passengers: who }) });
      setDone(true);
    } catch (e) {
      setProblem(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Claim a refund")}
      footer={done ? <Button onClick={onClose}>{tr("Close")}</Button> : <><Button variant="outline" onClick={onClose}>{tr("Cancel")}</Button><Button onClick={send} loading={busy} disabled={!reason}>{tr("Send claim")}</Button></>}
    >
      {done ? (
        <Done>{tr("We have received your claim. You will get the decision here and by email.")}</Done>
      ) : loading ? <Spinner label={tr("Checking your journey")} /> : error ? <Alert kind="error">{error}</Alert> : data?.reason ? (
        <Alert kind="warning">{data.reason}</Alert>
      ) : (
        <div className="space-y-4 text-sm">
          <p>{tr("Use this when the train was cancelled, was very late, or you could not travel. If your plans have changed before departure, cancel the booking instead.")}</p>
          <fieldset>
            <legend className="label">{tr("What happened?")}</legend>
            <ul className="divide-y divide-line rounded-lg border border-line">
              {data?.reasons.map((r) => (
                <li key={r.reason}>
                  <label className={`flex min-h-11 items-start gap-3 px-3 py-2.5 ${r.blocked ? "" : "cursor-pointer"}`}>
                    <input type="radio" name="claim-reason" className="mt-0.5 size-4 accent-royal-600" disabled={!!r.blocked} checked={reason === r.reason} onChange={() => setReason(r.reason)} />
                    <span className="min-w-0"><span className={r.blocked ? "text-muted" : "font-medium"}>{say(CLAIM_REASON_LABELS[r.reason])}</span>{r.blocked && <span className="block text-xs text-muted">{say(r.blocked)}</span>}</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          {reason && reason !== "TRAIN_CANCELLED" && everyone.length > 1 && (
            <fieldset>
              <legend className="label">{tr("Who did not travel?")}</legend>
              <div className="grid gap-1 sm:grid-cols-2">
                {everyone.map((i) => (
                  <label key={i} className="flex min-h-9 cursor-pointer items-center gap-2">
                    <input type="checkbox" className="size-4 accent-royal-600" checked={who.includes(i)} onChange={(e) => setWho(e.target.checked ? [...who, i].sort((x, y) => x - y) : who.filter((x) => x !== i))} />
                    <span className="truncate">{b.passengers[i]!.name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {reason && (
            <div>
              <label htmlFor="claim-details" className="label">{tr("Tell us what happened")}</label>
              <textarea id="claim-details" className="input min-h-24" maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} />
            </div>
          )}
          <p className="text-xs text-muted">{tr("Surya Travels checks every claim against its own records and decides the amount. If it is approved, these passengers can no longer travel on this ticket.")}</p>
          {problem && <Alert kind="error">{problem}</Alert>}
        </div>
      )}
    </Modal>
  );
}
