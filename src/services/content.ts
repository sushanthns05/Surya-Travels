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

export const DEFAULT_CONTACT = {
  email: "suryatravels26@gmail.com",
  phone: "+91 8123465790",
  address: "Bengaluru, Karnataka (Main Office)",
};

export async function getPublicSettings(): Promise<PublicSettings | null> {
  const s = await getDoc(doc(db, "appSettings", "public"));
  if (!s.exists()) {
    return {
      companyName: "Surya Travels",
      contact: DEFAULT_CONTACT,
      support: { hours: "24×7", email: DEFAULT_CONTACT.email, phone: DEFAULT_CONTACT.phone },
      policies: { terms: "", cancellation: "", privacy: "" },
    };
  }
  const data = s.data() as PublicSettings;
  return {
    ...data,
    contact: {
      email: data.contact?.email || DEFAULT_CONTACT.email,
      phone: data.contact?.phone || DEFAULT_CONTACT.phone,
      address: data.contact?.address || DEFAULT_CONTACT.address,
    },
    support: {
      hours: data.support?.hours || "24×7",
      email: data.support?.email || DEFAULT_CONTACT.email,
      phone: data.support?.phone || DEFAULT_CONTACT.phone,
    },
  };
}
