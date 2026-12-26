import { collection, doc, getDoc, getDocs, query, where } from "@/services/store";
import { db } from "@/services/store";
import { SURYA_CONTACT, SURYA_FAQS, SURYA_POLICIES, SURYA_SUPPORT, isPlaceholderText } from "@shared";

export interface Announcement { id: string; title: string; body: string; kind: "info" | "warning" | "promo"; active: boolean; order: number }
export interface Faq { id: string; question: string; answer: string; category: string; order: number; active: boolean }
export interface PublicSettings {
  companyName: string;
  contact: { email: string; phone: string; address: string };
  support: { hours: string; email: string; phone: string };
  policies: { terms: string; cancellation: string; privacy: string };
}

/** Pre-launch placeholder text is never shown: placeholder fields fall back to Surya's standard content. */
const clean = (v: string | undefined | null, fallback: string) => (v && v.trim() && !isPlaceholderText(v) ? v : fallback);

export async function getAnnouncements(): Promise<Announcement[]> {
  const snap = await getDocs(query(collection(db, "announcements"), where("active", "==", true)));
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<Announcement, "id">) }))
    .filter((a) => !isPlaceholderText(a.title))
    .map((a) => ({ ...a, body: isPlaceholderText(a.body) ? "" : a.body }))
    .sort((a, b) => a.order - b.order);
}

export async function getFaqs(): Promise<Faq[]> {
  const snap = await getDocs(query(collection(db, "faqs"), where("active", "==", true)));
  const faqs = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Faq, "id">) }));
  const out = faqs.flatMap((f) => {
    if (!isPlaceholderText(f.answer) && !isPlaceholderText(f.question)) return [f];
    const std = SURYA_FAQS.find((x) => x.order === f.order || x.question === f.question);
    return std ? [{ ...f, ...std }] : [];
  });
  // Standard answers that are missing (for example newer FAQs) are added after the admin's own.
  for (const std of SURYA_FAQS) if (!out.some((f) => f.question === std.question)) out.push({ id: `std-${std.order}`, active: true, ...std });
  return out.sort((a, b) => a.order - b.order);
}

export const DEFAULT_CONTACT = SURYA_CONTACT;
/** Shown until the saved support details arrive, and when they can't be read. */
export const DEFAULT_SUPPORT = SURYA_SUPPORT;

export async function getPublicSettings(): Promise<PublicSettings | null> {
  const s = await getDoc(doc(db, "appSettings", "public"));
  const data = (s.exists() ? s.data() : {}) as Partial<PublicSettings>;
  return {
    companyName: clean(data.companyName, "Surya Travels"),
    contact: {
      email: clean(data.contact?.email, SURYA_CONTACT.email),
      phone: clean(data.contact?.phone, SURYA_CONTACT.phone),
      address: clean(data.contact?.address, SURYA_CONTACT.address),
    },
    support: {
      hours: clean(data.support?.hours, SURYA_SUPPORT.hours),
      email: clean(data.support?.email, SURYA_SUPPORT.email),
      phone: clean(data.support?.phone, SURYA_SUPPORT.phone),
    },
    policies: {
      terms: clean(data.policies?.terms, SURYA_POLICIES.terms),
      cancellation: clean(data.policies?.cancellation, SURYA_POLICIES.cancellation),
      privacy: clean(data.policies?.privacy, SURYA_POLICIES.privacy),
    },
  };
}
