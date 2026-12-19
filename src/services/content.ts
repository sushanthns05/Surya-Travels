import { collection, doc, getDoc, getDocs, query, where } from "firebase/firestore";
import { db } from "@/firebase/config";

export interface Announcement { id: string; title: string; body: string; kind: "info" | "warning" | "promo"; active: boolean; order: number }
export interface Faq { id: string; question: string; answer: string; category: string; order: number; active: boolean }
export interface PublicSettings {
  companyName: string;
  contact: { email: string; phone: string; address: string };
  support: { hours: string; email: string; phone: string };
  policies: { terms: string; cancellation: string; privacy: string };
}

export async function getAnnouncements(): Promise<Announcement[]> {
  const snap = await getDocs(query(collection(db, "announcements"), where("active", "==", true)));
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Announcement, "id">) })).sort((a, b) => a.order - b.order);
}

export async function getFaqs(): Promise<Faq[]> {
  const snap = await getDocs(query(collection(db, "faqs"), where("active", "==", true)));
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Faq, "id">) })).sort((a, b) => a.order - b.order);
}

export async function getPublicSettings(): Promise<PublicSettings | null> {
  const s = await getDoc(doc(db, "appSettings", "public"));
  return s.exists() ? (s.data() as PublicSettings) : null;
}
