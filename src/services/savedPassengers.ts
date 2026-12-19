import { addDoc, collection, deleteDoc, doc, getDocs, serverTimestamp, updateDoc } from "firebase/firestore";
import { db } from "@/firebase/config";
import type { Gender } from "@shared";

export interface SavedPassenger {
  id: string;
  name: string;
  age: number;
  gender: Gender;
  berthPreference?: string;
  nationality?: string;
}

const col = (uid: string) => collection(db, "users", uid, "savedPassengers");

export async function listSavedPassengers(uid: string): Promise<SavedPassenger[]> {
  const snap = await getDocs(col(uid));
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SavedPassenger, "id">) })).sort((a, b) => a.name.localeCompare(b.name));
}

export async function addSavedPassenger(uid: string, p: Omit<SavedPassenger, "id">) {
  await addDoc(col(uid), { name: p.name, age: Number(p.age), gender: p.gender, berthPreference: p.berthPreference ?? "NO_PREF", nationality: p.nationality ?? "Indian", updatedAt: serverTimestamp() });
}

export async function updateSavedPassenger(uid: string, id: string, p: Omit<SavedPassenger, "id">) {
  await updateDoc(doc(db, "users", uid, "savedPassengers", id), { name: p.name, age: Number(p.age), gender: p.gender, berthPreference: p.berthPreference ?? "NO_PREF", nationality: p.nationality ?? "Indian", updatedAt: serverTimestamp() });
}

export async function deleteSavedPassenger(uid: string, id: string) {
  await deleteDoc(doc(db, "users", uid, "savedPassengers", id));
}
