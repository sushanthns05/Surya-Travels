import { Plus, Trash2, UserRound } from "lucide-react";
import { clsx } from "clsx";
import { Button } from "@/components/common/ui";
import type { MasterList } from "@/services/savedPassengers";
import { blankPassenger, seatPerson, type PassengerRow, type Trip } from "@/utils/masterList";
import { BERTH_PREFERENCES, berthPreferencesFor, contactSchema, passengerSchema, travelAge, zodFieldErrors, type BerthPreference, type TrainClass } from "@shared";
import type { ContactInput } from "@/utils/draft";
import { mark, say, tr, useLang } from "@/i18n";
import { BERTH_LABELS } from "./berthLabels";
import { MasterListPicker } from "./MasterListPicker";

export { blankPassenger, type PassengerRow };

/** Validates rows + contact. Returns a flat map like { "0.name": "…", "contact.phone": "…" }. */
export function validatePassengers(rows: PassengerRow[], contact: ContactInput, opts: { ladiesSeats?: string[] } = {}): Record<string, string> {
  const errors: Record<string, string> = {};
  rows.forEach((r, i) => {
    const res = passengerSchema.safeParse(r);
    if (!res.success) for (const [k, v] of Object.entries(zodFieldErrors(res.error))) errors[`${i}.${k}`] = v;
    if (r.seatId && opts.ladiesSeats?.includes(r.seatId) && r.gender && r.gender !== "F") errors[`${i}.gender`] = `Seat ${r.seatId} is reserved for women`;
  });
  if (rows.length && !rows.some((r) => Number(r.age) >= 12)) errors["0.age"] ??= mark("At least one passenger must be 12 years or older");
  const c = contactSchema.safeParse(contact);
  if (!c.success) for (const [k, v] of Object.entries(zodFieldErrors(c.error))) errors[`contact.${k}`] = v;
  return errors;
}

export function PassengerForm({
  rows,
  onChange,
  contact,
  onContactChange,
  errors,
  mode,
  max,
  ladiesSeats = [],
  fixedCount = false,
  cls,
  date,
  list,
}: {
  rows: PassengerRow[];
  onChange: (rows: PassengerRow[]) => void;
  contact: ContactInput;
  onContactChange: (c: ContactInput) => void;
  errors: Record<string, string>;
  mode: "train" | "bus";
  max: number;
  ladiesSeats?: string[];
  fixedCount?: boolean;
  /** Train class: only the berth or seat types it has are offered. */
  cls?: TrainClass;
  /** Journey date, for the ages of people on the master list. */
  date: string;
  list: MasterList;
}) {
  useLang();
  const trip: Trip = { date, cls, max, fixedCount, ladiesSeats };

  const update = (i: number, patch: Partial<PassengerRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const preferences: readonly BerthPreference[] = cls ? berthPreferencesFor(cls) : BERTH_PREFERENCES;
  const err = (i: number, f: string) => errors[`${i}.${f}`];

  return (
    <div className="space-y-4">
      <MasterListPicker list={list} rows={rows} onChange={onChange} trip={trip} />
      {rows.map((r, i) => (
        <fieldset key={i} className="rounded-xl border border-line p-4">
          <legend className="flex items-center gap-2 px-1 text-sm font-semibold">
            <UserRound className="size-4 text-muted" aria-hidden />{" "}{tr("Passenger {0}", i + 1)}
            {r.seatId && (
              <span className={clsx("rounded px-1.5 py-0.5 text-xs", ladiesSeats.includes(r.seatId) ? "bg-pink-50 text-pink-700" : "bg-navy-50 text-navy-900")}>
                {tr("Seat {0}{1}", r.seatId, ladiesSeats.includes(r.seatId) ? tr(" · Ladies") : "")}
              </span>
            )}
          </legend>
          {fixedCount && list.people.length > 0 && (
            <div className="mb-3">
              <label className="sr-only" htmlFor={`saved-${i}`}>{tr("Who sits here?")}</label>
              <select
                id={`saved-${i}`}
                className="input h-9 py-1 text-xs sm:w-64"
                value={r.savedId ?? ""}
                onChange={(e) => {
                  const p = list.people.find((x) => x.id === e.target.value);
                  if (p) onChange(seatPerson(rows, i, p, trip));
                }}
              >
                <option value="" disabled>{tr("Choose from master list…")}</option>
                {list.people.map((p) => <option key={p.id} value={p.id}>{p.name} ({travelAge(p, date)}, {p.gender})</option>)}
              </select>
            </div>
          )}
          <div className={clsx("grid gap-3", mode === "train" ? "sm:grid-cols-2 lg:grid-cols-[2fr_0.7fr_1fr_1.2fr_1fr]" : "sm:grid-cols-[2fr_0.7fr_1fr]")}>
            <Input id={`p${i}-name`} label={tr("Full name")} value={r.name} onChange={(v) => update(i, { name: v, savedId: undefined })} error={err(i, "name")} autoComplete="name" />
            <Input id={`p${i}-age`} label={tr("Age")} type="number" inputMode="numeric" value={String(r.age ?? "")} onChange={(v) => update(i, { age: v === "" ? ("" as unknown as number) : Number(v) })} error={err(i, "age")} />
            <div>
              <label htmlFor={`p${i}-gender`} className="label">{tr("Gender")}</label>
              <select id={`p${i}-gender`} className={clsx("input", err(i, "gender") && "input-error")} value={r.gender ?? ""} onChange={(e) => update(i, { gender: e.target.value as PassengerRow["gender"] })} aria-invalid={!!err(i, "gender") || undefined}>
                <option value="">{tr("Select")}</option>
                <option value="F">{tr("Female")}</option>
                <option value="M">{tr("Male")}</option>
                <option value="O">{tr("Other")}</option>
              </select>
              {err(i, "gender") && <p className="mt-1 text-xs text-red-600" role="alert">{say(err(i, "gender")!)}</p>}
            </div>
            {mode === "train" && (
              <>
                <div>
                  <label htmlFor={`p${i}-berth`} className="label">{preferences.includes("LOWER") ? tr("Berth preference") : tr("Seat preference")}</label>
                  <select id={`p${i}-berth`} className="input" value={preferences.includes(r.berthPreference as BerthPreference) ? r.berthPreference : "NO_PREF"} onChange={(e) => update(i, { berthPreference: e.target.value })}>
                    {preferences.map((b) => <option key={b} value={b}>{say(BERTH_LABELS[b]!)}</option>)}
                  </select>
                </div>
                <Input id={`p${i}-nat`} label={tr("Nationality")} value={r.nationality ?? "Indian"} onChange={(v) => update(i, { nationality: v })} error={err(i, "nationality")} />
              </>
            )}
          </div>
          {mode === "train" && Number(r.age) > 0 && Number(r.age) < 5 && <p className="mt-2 text-xs text-muted">{tr("Children under 5 travel free without a separate berth.")}</p>}
          {!fixedCount && rows.length > 1 && (
            <button type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))} className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-red-700 hover:underline">
              <Trash2 className="size-3.5" />{" "}{tr("Remove passenger")}
            </button>
          )}
        </fieldset>
      ))}
      {!fixedCount && rows.length < max && (
        <Button variant="outline" size="sm" onClick={() => onChange([...rows, blankPassenger()])} icon={<Plus className="size-4" />}>
          {tr("Add passenger ({0}/{1})", rows.length, max)}
        </Button>
      )}
      <fieldset className="rounded-xl border border-line p-4">
        <legend className="px-1 text-sm font-semibold">{tr("Contact details")}</legend>
        <p className="mb-3 text-xs text-muted">{tr("Your ticket and booking updates are linked to these details.")}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input id="contact-phone" label={tr("Mobile number")} type="tel" inputMode="tel" value={contact.phone} onChange={(v) => onContactChange({ ...contact, phone: v })} error={errors["contact.phone"]} placeholder={tr("10-digit Indian mobile")} autoComplete="tel-national" />
          <Input id="contact-email" label={tr("Email")} type="email" value={contact.email} onChange={(v) => onContactChange({ ...contact, email: v })} error={errors["contact.email"]} autoComplete="email" />
        </div>
      </fieldset>
    </div>
  );
}

function Input({ id, label, value, onChange, error, type = "text", ...rest }: { id: string; label: string; value: string; onChange: (v: string) => void; error?: string; type?: string; inputMode?: "numeric" | "tel"; autoComplete?: string; placeholder?: string }) {
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <input id={id} type={type} className={clsx("input", error && "input-error")} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error || undefined} {...rest} />
      {error && <p className="mt-1 text-xs text-red-600" role="alert">{say(error)}</p>}
    </div>
  );
}
