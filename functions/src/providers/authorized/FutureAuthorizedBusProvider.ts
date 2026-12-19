import type { BusProvider } from "../types";
import { fail } from "../../lib/errors";

/**
 * Placeholder for an authorised bus operator / aggregator API. Credentials must be server-side secrets.
 * Calls fail clearly until an agreement and credentials exist.
 */
export class FutureAuthorizedBusProvider implements BusProvider {
  readonly id = "authorized-bus";
  readonly isDemo = false;
  private notConfigured(): never {
    return fail("failed-precondition", "Live bus inventory is not configured. An authorised operator or aggregator integration is required.");
  }
  async searchBuses(): Promise<never> { return this.notConfigured(); }
  async getBusDetails(): Promise<never> { return this.notConfigured(); }
  async getSeatAvailability(): Promise<never> { return this.notConfigured(); }
  async getFare(): Promise<never> { return this.notConfigured(); }
  async holdSeats(): Promise<never> { return this.notConfigured(); }
  async bookTicket(): Promise<never> { return this.notConfigured(); }
  async cancelTicket(): Promise<never> { return this.notConfigured(); }
}
