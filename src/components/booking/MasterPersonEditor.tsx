import { useState } from "react";
import { Alert, Button, Modal, SelectInput, TextInput } from "@/components/common/ui";
import { addSavedPassenger, updateSavedPassenger, type SavedPassenger } from "@/services/savedPassengers";
import { useAuth } from "@/contexts/AuthContext";
import { errorMessage } from "@/services/api";
import { BERTH_PREFERENCES, MASTER_RELATION_LABELS, MASTER_RELATIONS, masterPersonSchema, nameSchema, todayIST, travelAge, zodFieldErrors, type MasterPerson } from "@shared";
import { mark, say, tr, useLang } from "@/i18n";
import { BERTH_LABELS } from "./berthLabels";
import { blankIdProof, IdProofInputs, idProofPayload, validateIdProof, type IdProofInput } from "./IdProofFields";

/** Adds or changes one person on the master list. */
export function MasterPersonEditor({ uid, initial, first = false, onClose, onSaved }: { uid: string; initial: SavedPassenger | null; /** The list is empty: start with the customer. */ first?: boolean; onClose: () => void; onSaved: (id: string) => void | Promise<void> }) {
  useLang();
  const { user } = useAuth();
  const [p, setP] = useState({ name: initial?.name ?? (first ? (user?.displayName ?? "") : ""), relation: initial?.relation ?? (first ? "SELF" : ""), bornOn: initial?.bornOn ?? "", age: initial && !initial.bornOn ? String(initial.age) : "", gender: initial?.gender ?? "", berthPreference: initial?.berthPreference ?? "NO_PREF", nationality: initial?.nationality ?? "Indian" });
  const [id, setId] = useState<IdProofInput>(initial?.idProof ?? blankIdProof());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const put = (x: Partial<typeof p>) => setP((o) => ({ ...o, ...x }));

  const save = async () => {
    const name = nameSchema.safeParse(p.name);
    const e: Record<string, string> = { ...(name.success ? {} : { name: name.error.issues[0]!.message }), ...validateIdProof(id, false) };
    if (!p.gender) e.gender = mark("Select a gender");
    if (!p.bornOn && !p.age) e.bornOn = mark("Enter a date of birth or an age");
    const r = masterPersonSchema.safeParse({ ...p, name: name.data ?? p.name, age: p.bornOn ? 1 : Number(p.age), bornOn: p.bornOn || null, relation: p.relation || null, idProof: Object.keys(e).some((k) => k.startsWith("idProof")) ? null : idProofPayload(id) });
    if (!r.success) for (const [k, v] of Object.entries(zodFieldErrors(r.error))) e[k] ??= k === "age" ? mark("Enter a valid age") : v;
    if (p.bornOn || !p.age) delete e.age;
    setErrors(e);
    if (Object.keys(e).length || !r.success) return;
    setBusy(true);
    try {
      const saved: MasterPerson = r.data;
      const pid = initial ? (await updateSavedPassenger(uid, initial.id, saved), initial.id) : await addSavedPassenger(uid, saved);
      await onSaved(pid);
    } catch (x) {
      setErrors({ _form: errorMessage(x) });
      setBusy(false);
    }
  };
  const bornOk = /^\d{4}-\d{2}-\d{2}$/.test(p.bornOn) && p.bornOn <= todayIST();

  return (
    <Modal open onClose={onClose} title={initial ? tr("Edit {0}", initial.name) : tr("Add to master list")} footer={<><Button variant="outline" onClick={onClose}>{tr("Cancel")}</Button><Button onClick={() => void save()} loading={busy}>{tr("Save")}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><TextInput label={tr("Full name")} hint={tr("As on the photo ID")} value={p.name} maxLength={60} autoComplete="off" onChange={(e) => put({ name: e.target.value })} error={errors.name} /></div>
        <SelectInput label={tr("Relationship")} value={p.relation} onChange={(e) => put({ relation: e.target.value as typeof p.relation })} options={[{ value: "", label: tr("Select") }, ...MASTER_RELATIONS.map((r) => ({ value: r, label: say(MASTER_RELATION_LABELS[r]) }))]} />
        <SelectInput label={tr("Gender")} value={p.gender} onChange={(e) => put({ gender: e.target.value as typeof p.gender })} error={errors.gender} options={[{ value: "", label: tr("Select") }, { value: "F", label: tr("Female") }, { value: "M", label: tr("Male") }, { value: "O", label: tr("Other") }]} />
        <TextInput label={tr("Date of birth")} type="date" max={todayIST()} value={p.bornOn} onChange={(e) => put({ bornOn: e.target.value })} error={errors.bornOn} hint={bornOk ? tr("Age today: {0}. It is kept up to date for you.", travelAge({ age: 1, bornOn: p.bornOn }, todayIST())) : undefined} />
        {!p.bornOn && <TextInput label={tr("Or age, if you don't know the date")} type="number" inputMode="numeric" min={1} max={120} value={p.age} onChange={(e) => put({ age: e.target.value })} error={errors.age} />}
        <SelectInput label={tr("Berth preference")} value={p.berthPreference} onChange={(e) => put({ berthPreference: e.target.value as typeof p.berthPreference })} options={BERTH_PREFERENCES.map((b) => ({ value: b, label: say(BERTH_LABELS[b]!) }))} />
        <TextInput label={tr("Nationality")} value={p.nationality} maxLength={40} onChange={(e) => put({ nationality: e.target.value })} error={errors.nationality} />
        <fieldset className="sm:col-span-2">
          <legend className="text-sm font-semibold">{tr("Photo ID{0}", tr(" (optional)"))}</legend>
          <p className="mb-2 text-xs text-muted">{tr("Only the last 4 characters, never the full number. We fill it in when this person carries the ID for a booking.")}</p>
          <IdProofInputs idPrefix="ml-id" value={id} onChange={setId} errors={errors} />
        </fieldset>
        {errors._form && <Alert kind="error" className="sm:col-span-2">{say(errors._form)}</Alert>}
      </div>
    </Modal>
  );
}
