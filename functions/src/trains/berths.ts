/**
 * Berths of one class and quota on a train run: which are free on which part of the route, which one a passenger
 * gets, and giving them back. Pure functions that change the inventory state passed in (no database access).
 *
 * How a run's berths are recorded:
 * - `nextBerthSeq`, `berthLimit` and `freeBerths` give the berths nobody holds at all: numbers after
 *   `nextBerthSeq` up to `berthLimit`, plus the ones listed in `freeBerths`.
 * - `booked` counts berths that at least one passenger holds.
 * - `sold` lists every passenger's berth with the stations they travel between. When segment-wise booking is on
 *   (Admin → Settings), a berth is sold again on the stretches where nobody holds it. A held berth that is not in
 *   `sold` (sold before these records existed) always counts as taken for the whole journey, so it can't be sold twice.
 */
import { heldTotal, isLowerBerth, preferencePenalty, type BerthRule, type HeldQuota, type Quota, type QuotaCounts, type TrainClass } from "../shared";
import { fail } from "../lib/errors";

export const COACH_PREFIX: Record<TrainClass, string> = { "1A": "H", "2A": "A", "3A": "B", "3E": "M", SL: "S", CC: "C", EC: "E", "2S": "D" };
export const PER_COACH: Record<TrainClass, number> = { "1A": 24, "2A": 46, "3A": 64, "3E": 80, SL: 72, CC: 78, EC: 56, "2S": 108 };
const SLEEPER_BERTHS = ["LB", "MB", "UB", "LB", "MB", "UB", "SL", "SU"];

export interface Berth {
  coach: string;
  berth: number;
  berthType: string;
}

/** Coach, number and type of the nth berth of a class. */
export function simulatedBerth(cls: TrainClass, seq: number): Berth {
  const per = PER_COACH[cls];
  const coach = `${COACH_PREFIX[cls]}${Math.floor((seq - 1) / per) + 1}`;
  const berth = ((seq - 1) % per) + 1;
  const berthType = ["CC", "EC", "2S"].includes(cls)
    ? ["WS", "WS", "MS", "AS", "AS"][berth % 5]!
    : cls === "1A" ? (berth % 2 ? "LB" : "UB") : cls === "2A" ? ["LB", "UB", "LB", "UB", "SL", "SU"][(berth - 1) % 6]! : SLEEPER_BERTHS[(berth - 1) % 8]!;
  return { coach, berth, berthType };
}

const CLASS_OF_PREFIX = Object.fromEntries(Object.entries(COACH_PREFIX).map(([c, p]) => [p, c])) as Record<string, TrainClass>;

/** Number of a berth within its class (the reverse of simulatedBerth), or null for an unknown coach. */
export function berthSeq(coach: string | undefined, berth: number | undefined): number | null {
  const m = /^([A-Z])(\d{1,2})$/.exec(coach ?? "");
  const cls = m ? CLASS_OF_PREFIX[m[1]!] : undefined;
  if (!cls || !berth || +m![2]! < 1) return null;
  return (+m![2]! - 1) * PER_COACH[cls] + berth;
}

export interface Leg {
  from: string;
  to: string;
}
/** One passenger's berth (`s`) and the stations they travel between. */
export interface SoldLeg {
  s: number;
  f: string;
  t: string;
}

export interface TrainInventoryState {
  booked: number;
  rac: number;
  wl: number;
  nextBerthSeq: number;
  capacity: number;
  bookingOpen: boolean;
  exists: boolean;
  quota?: Quota;
  racLimit?: number;
  wlLimit?: number;
  /** Berths nobody holds that come before `nextBerthSeq` (given back by cancellations, or moved from the other quota). */
  freeBerths?: Berth[];
  /** Order in which RAC/WL passengers joined the queue (first come, first promoted). */
  nextQueueSeq?: number;
  /** Berths held back by Surya Travels (staff, emergency, counter quota): not sold online. */
  blocked?: number;
  /** Berths kept back for other quotas (Ladies, Premium Tatkal…) and not sold yet. General only. */
  quotaHeld?: Partial<QuotaCounts>;
  /** Passengers holding a berth booked through each of those quotas. General only. */
  quotaSold?: Partial<QuotaCounts>;
  /** Last berth number this quota may number new berths up to: General 1…limit, Tatkal after General's. */
  berthLimit?: number;
  /** When Tatkal closes for this run; unsold Tatkal berths then move to General. */
  releaseAt?: number;
  /** True once unsold Tatkal berths have moved to General for this run. */
  tatkalReleased?: boolean;
  /** Who holds which berth between which stations (see the file header). */
  sold?: SoldLeg[];
  /** Sold Tatkal berths now looked after by General, so their free stretches can be sold (Tatkal only). */
  handedOver?: number;
  /** Station codes of the train in order, to compare journeys. Not stored. */
  stops?: string[];
  /** Whether berths may be sold again on their free stretches (Admin → Settings). Not stored. */
  segmentWise?: boolean;
}

export interface PassengerAllocation {
  /** CAN: this passenger was cancelled while others on the ticket still travel. */
  status: "CNF" | "RAC" | "WL" | "CHILD_NO_BERTH" | "CAN";
  label: string;
  coach?: string;
  berth?: number;
  berthType?: string;
  position?: number;
  /** Order in the RAC/WL queue for this train, date, class and quota. */
  queueSeq?: number;
  /** Status when the ticket was booked (e.g. "WL 7"), kept after the passenger moves up. */
  bookingLabel?: string;
}

const WHOLE_RUN: Leg = { from: "", to: "" };

/** Berths that can still be confirmed: capacity minus berths held back by staff or kept for other quotas. */
export const sellableCapacity = (inv: Pick<TrainInventoryState, "capacity" | "blocked" | "quotaHeld">) => Math.max(0, inv.capacity - (inv.blocked ?? 0) - heldTotal(inv.quotaHeld));

/** Berths a quota kept in General can still sell. */
export const quotaFree = (inv: TrainInventoryState, q: HeldQuota) => Math.min(inv.quotaHeld?.[q] ?? 0, Math.max(0, inv.capacity - (inv.blocked ?? 0) - inv.booked));

function limitOf(inv: TrainInventoryState): number {
  // Older Tatkal stock had no limit: it is numbered on for as many berths as it has left.
  return inv.berthLimit ?? (inv.quota === "TQ" ? inv.nextBerthSeq + Math.max(0, inv.capacity - inv.booked) : inv.capacity);
}

/** Stop positions of a journey; an unknown station counts as the whole route, which is always safe. */
function range(inv: TrainInventoryState, from: string, to: string): [number, number] {
  const a = inv.stops?.indexOf(from) ?? -1;
  const b = inv.stops?.indexOf(to) ?? -1;
  return a < 0 || b <= a ? [-1, Number.MAX_SAFE_INTEGER] : [a, b];
}

/** True when two journeys can't share a berth. Getting off where the next passenger boards is fine. */
export function legsOverlap(inv: TrainInventoryState, a: Leg, b: Leg): boolean {
  if (!inv.segmentWise) return true;
  const [a1, a2] = range(inv, a.from, a.to);
  const [b1, b2] = range(inv, b.from, b.to);
  return a1 < b2 && b1 < a2;
}

/** Berths somebody holds on another stretch only, so they are free for this journey. */
function partlyFree(inv: TrainInventoryState, leg: Leg): number[] {
  if (!inv.segmentWise || !inv.sold?.length) return [];
  const free = new Map<number, boolean>();
  for (const e of inv.sold) free.set(e.s, (free.get(e.s) ?? true) && !legsOverlap(inv, leg, { from: e.f, to: e.t }));
  return [...free].filter(([, ok]) => ok).map(([s]) => s);
}

/** Numbers of the berths nobody holds. */
export function unheldBerths(inv: TrainInventoryState): number[] {
  const held = new Set((inv.sold ?? []).map((e) => e.s));
  const out = new Set<number>();
  for (const b of inv.freeBerths ?? []) {
    const s = berthSeq(b.coach, b.berth);
    if (s && !held.has(s)) out.add(s);
  }
  for (let s = inv.nextBerthSeq + 1; s <= limitOf(inv); s++) if (!held.has(s)) out.add(s);
  return [...out].sort((a, b) => a - b);
}

/** How many unheld berths may still be sold (berths held back stay out of it). */
const unheldForSale = (inv: TrainInventoryState) =>
  Math.max(0, Math.min(sellableCapacity(inv) - inv.booked, (inv.freeBerths?.length ?? 0) + Math.max(0, limitOf(inv) - inv.nextBerthSeq)));

/** Unheld berths a booking may choose from. Lower berths kept for the Senior Citizen quota are left out, so other passengers don't use them up. */
function unheldToChoose(inv: TrainInventoryState, cls: TrainClass): number[] {
  const all = unheldBerths(inv);
  const keep = inv.quotaHeld?.SS ?? 0;
  if (!keep) return all;
  const kept = new Set(all.filter((s) => isLowerBerth(simulatedBerth(cls, s).berthType)).slice(-keep));
  return all.filter((s) => !kept.has(s));
}

/** Berths that can be confirmed for a journey (the whole route when no journey is given). */
export const freeOnLeg = (inv: TrainInventoryState, leg: Leg = WHOLE_RUN) => unheldForSale(inv) + partlyFree(inv, leg).length;

/** Takes a berth out of the unheld ones. Returns false when somebody holds it. */
function takeUnheld(inv: TrainInventoryState, cls: TrainClass, seq: number): boolean {
  const free = inv.freeBerths ?? [];
  const k = free.findIndex((b) => berthSeq(b.coach, b.berth) === seq);
  if (k >= 0) {
    inv.freeBerths = free.filter((_, i) => i !== k);
    return true;
  }
  const limit = limitOf(inv);
  if (seq <= inv.nextBerthSeq || seq > limit) return false;
  const skipped: Berth[] = [];
  for (let s = inv.nextBerthSeq + 1; s < seq; s++) skipped.push(simulatedBerth(cls, s));
  inv.freeBerths = [...free, ...skipped];
  inv.nextBerthSeq = seq;
  return true;
}

/** Records that a passenger holds a berth on their journey. */
export function occupyBerth(inv: TrainInventoryState, cls: TrainClass, seq: number, leg: Leg = WHOLE_RUN): Berth {
  if (takeUnheld(inv, cls, seq)) inv.booked++;
  (inv.sold ??= []).push({ s: seq, f: leg.from, t: leg.to });
  return simulatedBerth(cls, seq);
}

/** Whether this inventory has the record of a passenger's berth. */
export const holdsBerth = (inv: TrainInventoryState, seq: number, leg: Leg) => (inv.sold ?? []).some((e) => e.s === seq && e.f === leg.from && e.t === leg.to);

const recordOf = (inv: TrainInventoryState, seq: number, leg: Leg) => (inv.sold ?? []).findIndex((e) => e.s === seq && e.f === leg.from && e.t === leg.to);

/** Journeys of everyone else recorded on a berth, leaving out one passenger who travels on `leg`. */
export function otherLegs(inv: TrainInventoryState, seq: number, leg: Leg): Leg[] {
  const own = recordOf(inv, seq, leg);
  return (inv.sold ?? []).flatMap((e, i) => (e.s === seq && i !== own ? [{ from: e.f, to: e.t }] : []));
}

/** Points one passenger's record at another berth (two passengers swapping). */
export function moveRecord(inv: TrainInventoryState, seq: number, toSeq: number, leg: Leg): void {
  const own = recordOf(inv, seq, leg);
  inv.sold = [...(inv.sold ?? []).filter((_, i) => i !== own), { s: toSeq, f: leg.from, t: leg.to }];
}

/** Whether a berth can be given to a passenger on this journey, including berths held back by staff. */
export const isFreeFor = (inv: TrainInventoryState, seq: number, leg: Leg) => unheldBerths(inv).includes(seq) || partlyFree(inv, leg).includes(seq);

/** Gives a passenger's berth back; it is unheld again once nobody else holds another stretch of it. */
export function vacateBerth(inv: TrainInventoryState, b: Berth, leg: Leg = WHOLE_RUN): void {
  const seq = berthSeq(b.coach, b.berth);
  if (!seq) return;
  const sold = inv.sold ?? [];
  const k = recordOf(inv, seq, leg);
  if (k >= 0) inv.sold = sold.filter((_, i) => i !== k);
  if ((inv.sold ?? []).some((e) => e.s === seq)) return; // another passenger holds this berth on another stretch
  if ((inv.freeBerths ?? []).some((f) => f.coach === b.coach && f.berth === b.berth)) return; // already given back
  inv.booked = Math.max(0, inv.booked - 1);
  (inv.freeBerths ??= []).push({ coach: b.coach, berth: b.berth, berthType: b.berthType });
}

/** Takes one unheld berth out of a quota (to move it to the other quota), or null when there is none. */
export function takeBerth(inv: TrainInventoryState, cls: TrainClass): Berth | null {
  const seq = unheldBerths(inv)[0];
  return seq !== undefined && takeUnheld(inv, cls, seq) ? simulatedBerth(cls, seq) : null;
}

// ───────────── choosing berths ─────────────

interface Candidate extends Berth {
  seq: number;
  unheld: boolean;
}

/** An unheld berth costs a little, so free stretches of berths in use are filled first and whole berths kept for long journeys. */
const UNHELD_COST = 5;
/** Moving up from RAC or the waitlist, a berth in the coach of the others on the ticket is worth this much. */
const OTHER_COACH_COST = 20;

/** Cheapest way to seat everyone in one coach: preferences first, then berths close together. */
function bestInCoach(c: Candidate[], prefs: (string | undefined)[], cls: TrainClass, unheldLeft: number): { seqs: Candidate[]; cost: number } | null {
  let best: { seqs: Candidate[]; cost: number } | null = null;
  const order = prefs.map((_, i) => i).sort((a, b) => Number(!prefs[a] || prefs[a] === "NO_PREF") - Number(!prefs[b] || prefs[b] === "NO_PREF") || a - b);
  for (let start = 0; start + prefs.length <= c.length; start++) {
    const used = new Set<number>();
    const chosen: Candidate[] = new Array(prefs.length);
    let unheld = unheldLeft;
    let cost = 0;
    let ok = true;
    for (const i of order) {
      let pick = -1;
      let pickPenalty = Infinity;
      for (let k = start; k < c.length && pickPenalty > 0; k++) {
        if (used.has(k) || (c[k]!.unheld && unheld <= 0)) continue;
        const pen = preferencePenalty(prefs[i], cls, c[k]!.berthType);
        if (pen < pickPenalty) {
          pick = k;
          pickPenalty = pen;
        }
      }
      if (pick < 0) {
        ok = false;
        break;
      }
      used.add(pick);
      chosen[i] = c[pick]!;
      cost += pickPenalty;
      if (c[pick]!.unheld) {
        unheld--;
        cost += UNHELD_COST;
      }
    }
    if (!ok) continue;
    const seqs = chosen.map((x) => x.seq);
    const low = Math.min(...seqs);
    cost += Math.max(...seqs) - low - (seqs.length - 1) + low * 0.001;
    if (!best || cost < best.cost) best = { seqs: chosen, cost };
  }
  return best;
}

/**
 * Chooses berths for passengers travelling together: in one coach when a coach has room for all of them, meeting
 * each one's preference where possible, close together. Returns fewer berths than passengers when there aren't
 * enough (the first passengers get them). Doesn't change the inventory.
 */
export function pickBerths(inv: TrainInventoryState, cls: TrainClass, prefs: (string | undefined)[], leg: Leg = WHOLE_RUN, nearCoaches: string[] = []): number[] {
  let unheldLeft = unheldForSale(inv);
  const partly = partlyFree(inv, leg);
  if (!prefs.length || unheldLeft + partly.length === 0) return [];
  let candidates: Candidate[] = [
    ...partly.map((seq) => ({ ...simulatedBerth(cls, seq), seq, unheld: false })),
    ...(unheldLeft ? unheldToChoose(inv, cls) : []).map((seq) => ({ ...simulatedBerth(cls, seq), seq, unheld: true })),
  ].sort((a, b) => a.seq - b.seq);
  const out: number[] = [];
  while (out.length < prefs.length && candidates.length) {
    const want = prefs.slice(out.length);
    const coaches = new Map<string, Candidate[]>();
    for (const c of candidates) coaches.set(c.coach, [...(coaches.get(c.coach) ?? []), c]);
    const left = unheldLeft;
    const room = (c: Candidate[]) => c.filter((x) => !x.unheld).length + Math.min(left, c.filter((x) => x.unheld).length);
    const most = Math.max(...[...coaches.values()].map(room));
    if (most <= 0) break;
    // Everyone in one coach if possible; otherwise fill the coach with the most room, then continue with the rest.
    const n = Math.min(want.length, most);
    let best: { seqs: Candidate[]; cost: number } | null = null;
    for (const [coach, c] of coaches) {
      if (room(c) < n) continue;
      const r = bestInCoach(c, want.slice(0, n), cls, left);
      if (!r) continue;
      if (nearCoaches.length && !nearCoaches.includes(coach)) r.cost += OTHER_COACH_COST;
      if (!best || r.cost < best.cost) best = r;
    }
    if (!best) break;
    const taken = new Set(best.seqs.map((x) => x.seq));
    unheldLeft -= best.seqs.filter((x) => x.unheld).length;
    out.push(...best.seqs.map((x) => x.seq));
    candidates = candidates.filter((x) => !taken.has(x.seq));
  }
  return out;
}

/** Berths for a new booking under the customer's "book only if" rule. Refuses the booking when it can't be met. */
export function pickForRule(inv: TrainInventoryState, cls: TrainClass, prefs: (string | undefined)[], leg: Leg, rule: BerthRule): number[] {
  let seqs = pickBerths(inv, cls, prefs, leg);
  if (rule === "NONE" || !prefs.length) return seqs;
  if (seqs.length < prefs.length) fail("resource-exhausted", "There aren't enough confirmed berths for everyone, so nothing was booked. Choose \"Book anyway\", another class or another train.");
  const coachesOf = (x: number[]) => new Set(x.map((s) => simulatedBerth(cls, s).coach)).size;
  if (rule === "SAME_COACH" && coachesOf(seqs) > 1) fail("resource-exhausted", "No coach has enough berths left for all of you together, so nothing was booked.");
  const hasLower = (x: number[]) => x.some((s) => isLowerBerth(simulatedBerth(cls, s).berthType));
  if (rule === "ONE_LOWER" && !hasLower(seqs)) {
    // Ask for a lower berth for one passenger, starting with those who have no preference of their own.
    const order = prefs.map((_, i) => i).sort((a, b) => Number(!!prefs[a] && prefs[a] !== "NO_PREF") - Number(!!prefs[b] && prefs[b] !== "NO_PREF") || a - b);
    seqs = order.map((i) => pickBerths(inv, cls, prefs.map((p, k) => (k === i ? "LOWER" : p)), leg)).find((x) => x.length === prefs.length && hasLower(x)) ?? [];
    if (!seqs.length) fail("resource-exhausted", "No lower berth is left for this journey, so nothing was booked.");
  }
  return seqs;
}

// ───────────── Tatkal → General ─────────────

/**
 * Once Tatkal has closed: moves Tatkal berths nobody holds to General. With segment-wise booking, sold Tatkal
 * berths move too (unless Tatkal passengers are still waiting for them), so General can sell their free stretches.
 * Returns how many unheld berths moved.
 */
export function handOverToGeneral(tq: TrainInventoryState, gn: TrainInventoryState, cls: TrainClass): number {
  let moved = 0;
  for (let n = Math.max(0, sellableCapacity(tq) - tq.booked); n > 0; n--) {
    const b = takeBerth(tq, cls);
    if (!b) break;
    (gn.freeBerths ??= []).push(b);
    moved++;
  }
  gn.capacity += moved;
  tq.capacity -= moved;
  if (gn.segmentWise && !tq.wl && tq.sold?.length) {
    const berths = new Set(tq.sold.map((e) => e.s)).size;
    gn.sold = [...(gn.sold ?? []), ...tq.sold];
    tq.sold = [];
    gn.booked += berths;
    gn.capacity += berths;
    tq.booked = Math.max(0, tq.booked - berths);
    tq.capacity = Math.max(0, tq.capacity - berths);
    tq.handedOver = (tq.handedOver ?? 0) + berths;
  }
  return moved;
}
