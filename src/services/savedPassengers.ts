import { useMemo } from "react";
import { addDoc, collection, db, deleteDoc, doc, getDocs, serverTimestamp, updateDoc } from "@/services/store";
import { useAuth } from "@/contexts/AuthContext";
import { useAsync } from "@/hooks/useAsync";
import { MASTER_RELATIONS, type MasterPerson } from "@shared";

/** Someone on the customer's master list. People saved before dates of birth were asked for have only an age. */
export type SavedPassenger = MasterPerson & { id: string };

const col = (uid: string) => collection(db, "users", uid, "savedPassengers");
const order = (p: SavedPassenger) => (p.relation ? MASTER_RELATIONS.indexOf(p.relation) : MASTER_RELATIONS.length);

/** The customer first, then their family, then everyone else. */
export async function listSavedPassengers(uid: string): Promise<SavedPassenger[]> {
  const snap = await getDocs(col(uid));
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as MasterPerson) })).sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
}

const fields = (p: MasterPerson) => ({
  name: p.name, age: Number(p.age), bornOn: p.bornOn || null, gender: p.gender, relation: p.relation ?? null, berthPreference: p.berthPreference ?? "NO_PREF",
  nationality: p.nationality || "Indian", idProof: p.idProof ?? null, updatedAt: serverTimestamp(),
});
export async function addSavedPassenger(uid: string, p: MasterPerson) {
  return (await addDoc(col(uid), fields(p))).id;
}
export async function updateSavedPassenger(uid: string, id: string, p: MasterPerson) {
  await updateDoc(doc(db, "users", uid, "savedPassengers", id), fields(p));
}
export async function deleteSavedPassenger(uid: string, id: string) {
  await deleteDoc(doc(db, "users", uid, "savedPassengers", id));
}

/** The signed-in customer's master list. Empty while signed out. */
export function useMasterList() {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const { data, loading, error, refresh } = useAsync(async () => (uid ? listSavedPassengers(uid) : []), [uid]);
  return useMemo(() => ({ uid, people: data ?? [], loading, error, refresh }), [uid, data, loading, error, refresh]);
}
export type MasterList = ReturnType<typeof useMasterList>;
