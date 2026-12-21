import type { ClassAvailability, TrainClass, TrainSearchResult, BusSearchResult } from "../shared";

/**
 * Provider adapters decouple Surya Travels from any single inventory source.
 * The demo providers serve SIMULATED inventory stored in Firestore. Authorized providers
 * (IRCTC-authorised partner / bus aggregator) plug in behind the same interfaces once credentials exist.
 */
export interface TrainSearchQuery {
  from: string;
  to: string;
  date: string;
  classCode?: TrainClass;
}

export interface ProviderBookingResult {
  providerRef: string;
  simulated: boolean;
}

export interface TrainProvider {
  readonly id: string;
  readonly isDemo: boolean;
  searchTrains(q: TrainSearchQuery, now: number): Promise<TrainSearchResult[]>;
  getTrainDetails(trainId: string, q?: Partial<TrainSearchQuery>, now?: number): Promise<unknown>;
  getAvailability(trainId: string, q: TrainSearchQuery, now: number): Promise<ClassAvailability[]>;
  getFare(trainId: string, q: TrainSearchQuery & { classCode: TrainClass }): Promise<number>;
  bookTicket(booking: { id: string; reference: string }): Promise<ProviderBookingResult>;
  getBookingStatus(providerRef: string): Promise<{ status: string; simulated: boolean }>;
  cancelTicket(booking: { id: string; providerRef?: string | null }): Promise<{ ok: boolean; simulated: boolean }>;
}

export interface BusSearchQuery {
  fromCityId: string;
  toCityId: string;
  date: string;
}

export interface BusProvider {
  readonly id: string;
  readonly isDemo: boolean;
  searchBuses(q: BusSearchQuery, now: number): Promise<BusSearchResult[]>;
  getBusDetails(busId: string, date?: string): Promise<unknown>;
  getSeatAvailability(busId: string, date: string, uid: string | null, now: number, from?: string | null, to?: string | null): Promise<unknown>;
  getFare(busId: string, seatIds: string[]): Promise<number>;
  holdSeats(args: { busId: string; date: string; seatIds: string[]; uid: string; now: number }): Promise<{ holdId: string; expiresAt: number }>;
  bookTicket(booking: { id: string; reference: string }): Promise<ProviderBookingResult>;
  cancelTicket(booking: { id: string; providerRef?: string | null }): Promise<{ ok: boolean; simulated: boolean }>;
}
