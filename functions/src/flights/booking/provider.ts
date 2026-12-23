/** What a flight supplier must be able to do. Duffel sells other airlines; surya/provider.ts is Surya Airlines itself. */
import type { FlightOffer, FlightSearch, Price } from "../../shared/flights";

export interface ProviderOrder {
  id: string;
  live: boolean;
  /** The airline's booking reference (PNR). */
  bookingReference: string | null;
  cancelledAt: number | null;
  freeCancelUntil?: number | null;
  metadata: Record<string, string>;
  tickets: { number: string; passengerIds: string[] }[];
  passengers: { id: string; givenName: string; familyName: string }[];
  total: Price;
  /** An airline schedule change nobody has accepted yet. */
  scheduleChange: boolean;
  slices: { from: string; to: string; segments: { carrier: string | null; flightNumber: string; departLocal: string; arriveLocal: string }[] }[];
}
export interface OrderPassenger {
  id: string;
  title: string;
  givenName: string;
  familyName: string;
  gender: string;
  bornOn: string;
  email: string;
  phone: string;
  infantId?: string;
  passport?: { number: string; issuingCountry: string; expiresOn: string } | null;
}
export interface OrderRequest {
  offerId: string;
  total: Price;
  passengers: OrderPassenger[];
  services: { id: string; quantity: number }[];
  metadata: Record<string, string>;
}
export interface Cancellation {
  id: string;
  orderId: string;
  refund: Price | null;
  expiresAt: number | null;
  confirmedAt: number | null;
}
export interface FlightBookingProvider {
  id: string;
  live: boolean;
  search(q: FlightSearch): Promise<FlightOffer[]>;
  getOffer(id: string): Promise<FlightOffer>;
  createOrder(r: OrderRequest): Promise<ProviderOrder>;
  getOrder(id: string): Promise<ProviderOrder>;
  /** Looks for the order of one of our bookings after its answer was lost. */
  findOrder(bookingId: string, familyName: string): Promise<ProviderOrder | null>;
  quoteCancellation(orderId: string): Promise<Cancellation>;
  confirmCancellation(id: string): Promise<Cancellation>;
  /** Only for a supplier whose seats are ours: keeps the seats, at the price shown, while the customer pays. */
  hold?(bookingId: string, offerId: string, until: number): Promise<void>;
  release?(bookingId: string, offerId: string): Promise<void>;
}

/** `uncertain`: the supplier may have done it, so it must be checked and never simply repeated. */
export class ProviderError extends Error {
  constructor(message: string, public code: string, public uncertain: boolean, public requestId: string | null = null) {
    super(message);
  }
}
