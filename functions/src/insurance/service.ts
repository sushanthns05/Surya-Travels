/** Insurance companies (set up in Admin → Insurance), the premium on a booking, and the lists of insured passengers. */
import { FieldValue } from "firebase-admin/firestore";
import { writeAudit } from "../lib/audit";
import type { CallContext } from "../lib/context";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import { coveredPassengers, daysBetween, formatINR, istToEpoch, todayIST, type BookingInsurance, type InsuranceChoice, type InsuranceCompany, type InsuranceMode } from "../shared";
import type { BookingDoc } from "../bookings/service";
import type { FlightBookingDoc } from "../flights/bookings";

const companies = () => db().collection("insuranceCompanies");

export async function listInsuranceCompanies(): Promise<{ companies: InsuranceCompany[] }> {
  const snap = await companies().get();
  return { companies: snap.docs.map((d) => ({ ...(d.data() as Omit<InsuranceCompany, "id">), id: d.id })).sort((a, b) => a.premiumPaise - b.premiumPaise || a.name.localeCompare(b.name)) };
}

/** Companies a customer can choose for this kind of journey, cheapest first. */
export async function insuranceOptions(mode: InsuranceMode) {
  const list = (await listInsuranceCompanies()).companies.filter((c) => c.active && c.modes.includes(mode));
  return { companies: list.map(({ id, name, premiumPaise, policyNo, deathRupees, disabilityRupees, hospitalRupees, claimPhone, claimEmail, termsUrl }) => ({ id, name, premiumPaise, policyNo, deathRupees, disabilityRupees, hospitalRupees, claimPhone, claimEmail, termsUrl })) };
}

/** The insurance to keep with a booking. Refused, rather than charged differently, when it is no longer sold as shown. */
export async function chooseInsurance(mode: InsuranceMode, choice: InsuranceChoice | null | undefined, passengers: number[], trips = 1): Promise<BookingInsurance | null> {
  if (!choice || !passengers.length) return null;
  const c = (await companies().doc(choice.companyId).get()).data() as Omit<InsuranceCompany, "id"> | undefined;
  if (!c?.active || !c.modes.includes(mode)) return fail("failed-precondition", "This travel insurance is no longer offered. Choose another company, or continue without insurance.");
  if (c.premiumPaise !== choice.premiumPaise) return fail("aborted", `Travel insurance from ${c.name} now costs ${formatINR(c.premiumPaise, { decimals: true })} for each passenger. Nothing was booked. Please choose again.`);
  const { policyNo, deathRupees, disabilityRupees, hospitalRupees, claimPhone, claimEmail, termsUrl } = c;
  return { companyId: choice.companyId, company: c.name, premiumPaise: c.premiumPaise, passengers, trips, totalPaise: c.premiumPaise * passengers.length * trips, policyNo, deathRupees, disabilityRupees, hospitalRupees, claimPhone, claimEmail, termsUrl };
}

export async function upsertInsuranceCompany(ctx: CallContext, input: Omit<InsuranceCompany, "id"> & { id?: string }) {
  const { id, ...data } = input;
  const ref = id ? companies().doc(id) : companies().doc();
  await db().runTransaction(async (tx) => {
    const before = (await tx.get(ref)).data() ?? null;
    if (id && !before) fail("not-found", "Insurance company not found.");
    tx.set(ref, { ...data, updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid });
    writeAudit(ctx, { action: `insurance.company.${before ? "update" : "create"}`, entityType: "insuranceCompany", entityId: ref.id, before, after: data }, tx);
  });
  return { id: ref.id };
}

export interface InsuredRow {
  companyId: string;
  company: string;
  policyNo: string;
  mode: InsuranceMode;
  bookingId: string;
  reference: string;
  name: string;
  age: string;
  gender: string;
  service: string;
  from: string;
  to: string;
  departEpoch: number;
  arriveEpoch: number;
  phone: string;
  email: string;
  premiumPaise: number;
}

/** Everyone insured on journeys that start on these days (IST): what the companies need, and what is due to them. */
export async function listInsuredPassengers(q: { from: string; to: string; companyId?: string }): Promise<{ rows: InsuredRow[] }> {
  const days = daysBetween(q.from, q.to);
  if (days < 0) fail("invalid-argument", "The last day is before the first day.", { fields: { to: "Choose a day after the first one" } });
  if (days > 30) fail("invalid-argument", "Choose at most 31 days at a time.", { fields: { to: "Choose at most 31 days" } });
  const [ground, air] = await Promise.all([
    db().collection("bookings").where("journey.journeyDate", ">=", q.from).where("journey.journeyDate", "<=", q.to).get(),
    db().collection("flightBookings").where("arriveEpoch", ">=", istToEpoch(q.from, "00:00")).get(),
  ]);
  const rows: InsuredRow[] = [];
  for (const d of ground.docs) {
    const b = d.data() as BookingDoc;
    if (!b.insurance || b.status !== "CONFIRMED") continue;
    const { companyId, company, policyNo, premiumPaise } = b.insurance;
    const j = b.journey as Record<string, unknown>;
    const train = b.mode === "train";
    for (const i of coveredPassengers(b)) {
      const p = b.passengers[i]!;
      rows.push({
        companyId, company, policyNo, premiumPaise, mode: b.mode, bookingId: d.id, reference: b.reference, name: p.name, age: String(p.age), gender: p.gender,
        service: train ? `${j.trainNumber} ${j.trainName}` : String(j.busName ?? j.operatorName), from: String(train ? j.fromName : j.fromCity), to: String(train ? j.toName : j.toCity),
        departEpoch: b.journey.departureEpoch, arriveEpoch: b.journey.arrivalEpoch, phone: b.contact.phone, email: b.contact.email,
      });
    }
  }
  for (const d of air.docs) {
    const b = d.data() as unknown as FlightBookingDoc;
    if (!b.insurance || b.status !== "CONFIRMED") continue;
    const { companyId, company, policyNo, premiumPaise } = b.insurance;
    for (const s of b.offer.slices) {
      const first = s.segments[0]!, last = s.segments[s.segments.length - 1]!;
      const day = todayIST(first.departEpoch);
      if (day < q.from || day > q.to) continue;
      for (const i of b.insurance.passengers) {
        const p = b.passengers[i]!;
        rows.push({
          companyId, company, policyNo, premiumPaise, mode: "flight", bookingId: d.id, reference: b.reference, name: p.name, age: p.type === "adult" ? "Adult" : String(b.offer.passengers.find((x) => x.id === p.offerPassengerId)?.age ?? "Child"), gender: p.title === "mr" ? "M" : "F",
          service: s.segments.map((g) => g.flightNumber).join(", "), from: s.from.city, to: s.to.city, departEpoch: first.departEpoch, arriveEpoch: last.arriveEpoch, phone: b.contact.phone, email: b.contact.email,
        });
      }
    }
  }
  return { rows: rows.filter((r) => !q.companyId || r.companyId === q.companyId).sort((a, b) => a.departEpoch - b.departEpoch || a.reference.localeCompare(b.reference)) };
}
