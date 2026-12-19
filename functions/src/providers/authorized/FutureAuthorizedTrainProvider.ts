import type { TrainProvider } from "../types";
import { fail } from "../../lib/errors";

/**
 * Placeholder for an IRCTC-authorised partner integration (see docs/PROVIDER_INTEGRATION.md).
 * Reserved e-ticketing requires an approved IRCTC principal-agent / B2B partner agreement and the partner's
 * API credentials, which must be stored as server-side secrets (never in the web client).
 * Until those exist every call fails clearly instead of fabricating railway data.
 */
export class FutureAuthorizedTrainProvider implements TrainProvider {
  readonly id = "authorized-rail";
  readonly isDemo = false;
  private notConfigured(): never {
    return fail("failed-precondition", "Live railway inventory is not configured. An authorised railway booking partner is required.");
  }
  async searchTrains(): Promise<never> { return this.notConfigured(); }
  async getTrainDetails(): Promise<never> { return this.notConfigured(); }
  async getAvailability(): Promise<never> { return this.notConfigured(); }
  async getFare(): Promise<never> { return this.notConfigured(); }
  async bookTicket(): Promise<never> { return this.notConfigured(); }
  async getBookingStatus(): Promise<never> { return this.notConfigured(); }
  async cancelTicket(): Promise<never> { return this.notConfigured(); }
}

/** Railway PNR enquiry adapter (information service). Not available without an authorised data provider. */
export async function lookupRailwayPnr(pnr: string): Promise<never> {
  void pnr;
  return fail("failed-precondition", "Railway PNR enquiry is not configured. Surya Travels does not fabricate PNR results; please check with Indian Railways or an authorised source.");
}
