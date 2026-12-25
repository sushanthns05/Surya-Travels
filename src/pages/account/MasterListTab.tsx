import { useState } from "react";
import { Pencil, Plus, Trash2, Users } from "lucide-react";
import { Alert, Button, EmptyState, Spinner } from "@/components/common/ui";
import { BERTH_LABELS } from "@/components/booking/berthLabels";
import { MasterPersonEditor } from "@/components/booking/MasterPersonEditor";
import { deleteSavedPassenger, useMasterList, type SavedPassenger } from "@/services/savedPassengers";
import { errorMessage } from "@/services/api";
import { ID_PROOF_LABELS, MASTER_LIST_MAX, MASTER_RELATION_LABELS, todayIST, travelAge } from "@shared";
import { say, tr, useLang } from "@/i18n";

/** My account → Master list: the customer and their family, kept for faster booking. */
export function MasterListTab() {
  useLang();
  const { uid, people, loading, error, refresh } = useMasterList();
  const [editing, setEditing] = useState<SavedPassenger | "new" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const gender = { F: tr("Female"), M: tr("Male"), O: tr("Other") };
  const remove = async (p: SavedPassenger) => {
    if (!confirm(tr("Remove {0} from your master list? Tickets already booked don't change.", p.name))) return;
    setProblem(null);
    try {
      await deleteSavedPassenger(uid!, p.id);
      await refresh();
    } catch (e) {
      setProblem(errorMessage(e));
    }
  };
  const full = people.length >= MASTER_LIST_MAX;
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64"><h2 className="font-semibold">{tr("Master list")}</h2><p className="text-sm text-muted">{tr("Save yourself and your family once, then just tick who is travelling. Only you can see this list.")}</p></div>
        <Button size="sm" icon={<Plus className="size-4" />} disabled={full || !uid} onClick={() => setEditing("new")}>{tr("Add person")}</Button>
      </div>
      {(problem ?? error) && <Alert kind="error" className="mb-4">{say((problem ?? error)!)}</Alert>}
      {loading && !people.length ? <Spinner /> : !people.length ? (
        !error && <EmptyState icon={<Users className="size-6" />} title={tr("Nobody on your list yet")}>{tr("Start with yourself, then add your family with their berth preferences.")}</EmptyState>
      ) : (
        <ul className="card divide-y divide-line">
          {people.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="break-words font-medium">{p.name}{p.relation && <span className="ml-2 text-xs font-normal text-muted">{say(MASTER_RELATION_LABELS[p.relation])}</span>}</p>
                <p className="text-xs text-muted">{[tr("Age {0}", travelAge(p, todayIST())), gender[p.gender], p.berthPreference && p.berthPreference !== "NO_PREF" && tr("Berth: {0}", say(BERTH_LABELS[p.berthPreference] ?? "")), p.idProof && `${say(ID_PROOF_LABELS[p.idProof.type])} ••${p.idProof.last4}`].filter(Boolean).join(" · ")}</p>
                {!p.bornOn && <p className="mt-0.5 text-xs text-amber-800">{tr("Add a date of birth, so the age stays right.")}</p>}
              </div>
              <div className="flex shrink-0 gap-1">
                <button className="rounded p-2 hover:bg-canvas" aria-label={tr("Edit {0}", p.name)} onClick={() => setEditing(p)}><Pencil className="size-4" /></button>
                <button className="rounded p-2 text-red-700 hover:bg-red-50" aria-label={tr("Remove {0}", p.name)} onClick={() => void remove(p)}><Trash2 className="size-4" /></button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {full && <p className="mt-3 text-xs text-muted">{tr("Your list is full ({0} people). Remove someone to add another.", MASTER_LIST_MAX)}</p>}
      <p className="mt-3 text-xs text-muted">{tr("Passports for international flights are kept separately, encrypted, under My flights.")}</p>
      {editing && uid && <MasterPersonEditor uid={uid} initial={editing === "new" ? null : editing} first={!people.length} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await refresh(); }} />}
    </div>
  );
}
