import type { BerthRule, BusPoint, InsuranceChoice, Quota, TrainClass } from "@shared";
import type { PassengerRow } from "@/utils/masterList";
import type { IdProofInput } from "@/components/booking/IdProofFields";

export interface ContactInput {
  phone: string;
  email: string;
}

export interface TrainDraft {
  mode: "train";
  trainId: string;
  trainNumber: string;
  trainName: string;
  from: string;
  to: string;
  date: string;
  classCode: TrainClass;
  quota?: Quota;
  departure: string;
  arrival: string;
  durationMin: number;
  farePerAdultPaise: number;
  availabilityLabel: string;
  berthRule?: BerthRule;
  /** Some passengers would be waitlisted, so the choice below is offered. */
  waitlisted?: boolean;
  /** Move to another train if everyone is still waitlisted at chart time. */
  alternateOk?: boolean;
  idProof?: IdProofInput;
  /** Whose photo ID was filled in from the master list. Unset once it is typed by hand. */
  idFrom?: string;
  insurance?: InsuranceChoice | null;
  passengers: PassengerRow[];
  contact: ContactInput;
  idempotencyKey: string;
  isDemo: boolean;
}

export interface BusDraft {
  mode: "bus";
  busId: string;
  busName: string;
  operatorName: string;
  fromCityId: string;
  toCityId: string;
  date: string;
  departure: string;
  arrival: string;
  durationMin: number;
  holdId: string;
  holdExpiresAt: number;
  /** "TQ" when the server picked these seats from the trip's Tatkal quota. */
  quota?: "GN" | "TQ";
  tatkalChargePaise?: number;
  seats: { id: string; pricePaise: number; ladies: boolean }[];
  boarding: BusPoint;
  dropping: BusPoint;
  passengers: (PassengerRow & { seatId: string })[];
  idProof?: IdProofInput;
  /** Whose photo ID was filled in from the master list. Unset once it is typed by hand. */
  idFrom?: string;
  insurance?: InsuranceChoice | null;
  contact: ContactInput;
  idempotencyKey: string;
  isDemo: boolean;
}

export type Draft = TrainDraft | BusDraft;

const key = (mode: "train" | "bus") => `st.draft.${mode}`;

export function saveDraft(d: Draft): void {
  sessionStorage.setItem(key(d.mode), JSON.stringify(d));
}

export function loadDraft<M extends "train" | "bus">(mode: M): (M extends "train" ? TrainDraft : BusDraft) | null {
  try {
    const raw = sessionStorage.getItem(key(mode));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearDraft(mode: "train" | "bus"): void {
  sessionStorage.removeItem(key(mode));
}

export function newIdempotencyKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
