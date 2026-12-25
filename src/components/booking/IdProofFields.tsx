import { clsx } from "clsx";
import { ID_PROOF_LABELS, ID_PROOF_TYPES, idProofSchema, zodFieldErrors, type IdProofType } from "@shared";
import { say, tr, useLang } from "@/i18n";

export interface IdProofInput {
  type: IdProofType | "";
  last4: string;
}
export const blankIdProof = (): IdProofInput => ({ type: "", last4: "" });

/** Errors keyed "idProof.type" / "idProof.last4"; empty when the photo ID is complete, or left blank while optional. */
export function validateIdProof(v: IdProofInput, required: boolean): Record<string, string> {
  if (!required && !v.type && !v.last4) return {};
  const r = idProofSchema.safeParse(v);
  return r.success ? {} : Object.fromEntries(Object.entries(zodFieldErrors(r.error)).map(([k, m]) => [`idProof.${k}`, m]));
}

/** What is sent with a booking: nothing when the photo ID was left blank. */
export const idProofPayload = (v: IdProofInput) => (v.type ? { type: v.type, last4: v.last4.trim().toUpperCase() } : null);

/** Photo ID of the lead passenger. Only its type and last 4 characters are asked for, never the full number. */
export function IdProofFields({ value, onChange, errors, holder, required }: { value: IdProofInput; onChange: (v: IdProofInput) => void; errors: Record<string, string>; holder: string; required: boolean }) {
  useLang();
  return (
    <fieldset className="rounded-xl border border-line p-4">
      <legend className="px-1 text-sm font-semibold">{tr("Photo ID{0}", required ? "" : tr(" (optional)"))}</legend>
      <p className="mb-3 text-xs text-muted">
        {tr("Choose the government photo ID that {0} will carry, and enter only its last 4 characters. Staff check the original on board. Please don't enter the full number.", <b className="text-ink">{holder}</b>)}
      </p>
      <IdProofInputs idPrefix="id" value={value} onChange={onChange} errors={errors} />
    </fieldset>
  );
}

/** The two boxes on their own: also used on the master list. */
export function IdProofInputs({ idPrefix, value, onChange, errors }: { idPrefix: string; value: IdProofInput; onChange: (v: IdProofInput) => void; errors: Record<string, string> }) {
  useLang();
  const typeError = errors["idProof.type"];
  const numberError = errors["idProof.last4"];
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <label htmlFor={`${idPrefix}-type`} className="label">{tr("ID type")}</label>
        <select id={`${idPrefix}-type`} className={clsx("input", typeError && "input-error")} value={value.type} onChange={(e) => onChange({ ...value, type: e.target.value as IdProofInput["type"] })} aria-invalid={!!typeError || undefined}>
          <option value="">{tr("Select")}</option>
          {ID_PROOF_TYPES.map((t) => <option key={t} value={t}>{say(ID_PROOF_LABELS[t])}</option>)}
        </select>
        {typeError && <p className="mt-1 text-xs text-red-600" role="alert">{say(typeError)}</p>}
      </div>
      <div>
        <label htmlFor={`${idPrefix}-last4`} className="label">{tr("Last 4 characters")}</label>
        <input id={`${idPrefix}-last4`} className={clsx("input uppercase", numberError && "input-error")} value={value.last4} maxLength={4} autoComplete="off" inputMode={value.type === "AADHAAR" ? "numeric" : "text"} onChange={(e) => onChange({ ...value, last4: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} aria-invalid={!!numberError || undefined} />
        {numberError && <p className="mt-1 text-xs text-red-600" role="alert">{say(numberError)}</p>}
      </div>
    </div>
  );
}
