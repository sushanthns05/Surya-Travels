import { useState } from "react";
import { Plus, Users } from "lucide-react";
import { clsx } from "clsx";
import { listSavedPassengers, type MasterList, type SavedPassenger } from "@/services/savedPassengers";
import { addPerson, removePerson, type PassengerRow, type Trip } from "@/utils/masterList";
import { MASTER_LIST_MAX, MASTER_RELATION_LABELS, travelAge } from "@shared";
import { say, tr, useLang } from "@/i18n";
import { BERTH_LABELS } from "./berthLabels";
import { MasterPersonEditor } from "./MasterPersonEditor";

/** The customer's own people, to tick instead of typing. New people can be added without leaving the booking. */
export function MasterListPicker({ list, rows, onChange, trip }: { list: MasterList; rows: PassengerRow[]; onChange: (rows: PassengerRow[]) => void; trip: Trip }) {
  useLang();
  const [adding, setAdding] = useState(false);
  if (!list.uid || (list.loading && !list.people.length)) return null;
  const gender = { F: tr("Female"), M: tr("Male"), O: tr("Other") };
  const about = (p: SavedPassenger) => [
    p.relation && say(MASTER_RELATION_LABELS[p.relation]), travelAge(p, trip.date), gender[p.gender], trip.cls && p.berthPreference && p.berthPreference !== "NO_PREF" && say(BERTH_LABELS[p.berthPreference] ?? ""),
  ].filter(Boolean).join(" · ");
  return (
    <fieldset className="rounded-xl border border-line bg-canvas/60 p-4">
      <legend className="flex items-center gap-2 px-1 text-sm font-semibold"><Users className="size-4 text-muted" aria-hidden />{tr("Your master list")}</legend>
      <p className="text-xs text-muted">{list.people.length ? tr("Tick who is travelling. Their details are filled in below.") : tr("Save yourself and your family once, then just tick who is travelling.")}</p>
      {list.people.length > 0 && (
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {list.people.map((p) => {
            const on = rows.some((r) => r.savedId === p.id);
            const next = on ? null : addPerson(rows, p, trip);
            return (
              <label key={p.id} className={clsx("flex min-h-11 items-center gap-3 rounded-lg border border-line bg-white px-3 py-2 text-sm has-[:checked]:border-royal-600 has-[:checked]:bg-royal-50/50", on || next ? "cursor-pointer" : "opacity-60")}>
                <input type="checkbox" className="size-4 shrink-0 accent-royal-600" checked={on} disabled={!on && !next} onChange={() => onChange(on ? removePerson(rows, p.id, trip) : next!)} />
                <span className="min-w-0"><span className="block break-words font-medium">{p.name}</span><span className="block text-xs text-muted">{about(p)}</span></span>
              </label>
            );
          })}
        </div>
      )}
      {list.people.length < MASTER_LIST_MAX && (
        <button type="button" className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-royal-700 hover:underline" onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden />{tr("Add to master list")}</button>
      )}
      {adding && (
        <MasterPersonEditor uid={list.uid} initial={null} first={!list.people.length} onClose={() => setAdding(false)} onSaved={async (id) => {
          // Someone added here is almost always travelling, so they are ticked if there is room.
          const added = (await listSavedPassengers(list.uid!).catch(() => [])).find((p) => p.id === id);
          const next = added && addPerson(rows, added, trip);
          if (next) onChange(next);
          setAdding(false);
          await list.refresh();
        }} />
      )}
    </fieldset>
  );
}
