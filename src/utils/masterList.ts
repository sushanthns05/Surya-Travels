/** Filling the passengers of a booking from the customer's master list. */
import { travelAge, type PassengerInput, type TrainClass } from "@shared";
import type { SavedPassenger } from "@/services/savedPassengers";

export type PassengerRow = PassengerInput & {
  seatId?: string;
  /** Who this is on the master list. Dropped when the name is typed over. */
  savedId?: string;
};
export const blankPassenger = (seatId?: string): PassengerRow => ({ name: "", age: "" as unknown as number, gender: "" as never, berthPreference: "NO_PREF", nationality: "Indian", ...(seatId ? { seatId } : {}) });

export interface Trip {
  /** Journey date: ages are worked out for this day. */
  date: string;
  cls?: TrainClass;
  max: number;
  /** Bus: one passenger for each seat held, so rows are filled and emptied, never added or removed. */
  fixedCount?: boolean;
  ladiesSeats?: string[];
}

const isBlank = (r: PassengerRow) => !r.name.trim() && !r.age;
const forTrip = (p: SavedPassenger, t: Trip) => ({
  name: p.name, age: travelAge(p, t.date), gender: p.gender, nationality: p.nationality ?? "Indian", savedId: p.id,
  // Kept even if this class has no such berth: the form shows only the choices the class has, and it applies again if they change class.
  berthPreference: p.berthPreference ?? ("NO_PREF" as const),
});

/** Adds this person to the first free place. Null when there is none for them. */
export function addPerson(rows: PassengerRow[], p: SavedPassenger, t: Trip): PassengerRow[] | null {
  const ladies = (r: PassengerRow) => !!r.seatId && !!t.ladiesSeats?.includes(r.seatId);
  const free = rows.flatMap((r, i) => (isBlank(r) && (p.gender === "F" || !ladies(r)) ? [i] : []));
  // Women take the seats kept for women first, so the others stay open to everyone.
  const at = free.find((i) => ladies(rows[i]!)) ?? free[0];
  if (at !== undefined) return rows.map((r, i) => (i === at ? { ...r, ...forTrip(p, t) } : r));
  return !t.fixedCount && rows.length < t.max ? [...rows, { ...blankPassenger(), ...forTrip(p, t) }] : null;
}

export function removePerson(rows: PassengerRow[], id: string, t: Trip): PassengerRow[] {
  if (t.fixedCount) return rows.map((r) => (r.savedId === id ? { ...blankPassenger(r.seatId), ...(r.seatId && t.ladiesSeats?.includes(r.seatId) ? { gender: "F" as const } : {}) } : r));
  const left = rows.filter((r) => r.savedId !== id);
  return left.length ? left : [blankPassenger()];
}

/** Puts this person in one particular seat. If they already have another, the two passengers change places. */
export function seatPerson(rows: PassengerRow[], at: number, p: SavedPassenger, t: Trip): PassengerRow[] {
  const from = rows.findIndex((r) => r.savedId === p.id);
  return rows.map((r, i) => (i === at ? { ...r, ...forTrip(p, t) } : i === from ? { ...rows[at]!, seatId: r.seatId } : r));
}

/** Passengers typed in by hand who are not on the list yet. */
export function newPeople(rows: PassengerRow[], people: SavedPassenger[]): PassengerRow[] {
  const known = new Set(people.map((p) => p.name.trim().toLowerCase()));
  return rows.filter((r) => {
    const name = r.name.trim().toLowerCase();
    if (r.savedId || !name || known.has(name)) return false;
    known.add(name);
    return true;
  });
}

/** A name in the two parts airlines ask for: the last word is taken as the family name. */
export function splitName(name: string): { givenName: string; familyName: string } {
  const words = name.trim().split(/\s+/);
  return words.length > 1 ? { givenName: words.slice(0, -1).join(" "), familyName: words[words.length - 1]! } : { givenName: words[0] ?? "", familyName: "" };
}
