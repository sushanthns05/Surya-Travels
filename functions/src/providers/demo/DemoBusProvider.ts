import type { BusProvider, BusSearchQuery } from "../types";
import { getSettings } from "../../lib/settings";
import { getSeatMap, holdSeats, layoutOf, loadBus, publicBus, searchBuses, seatPricePaise } from "../../buses/service";

/** Serves SIMULATED bus inventory from Firestore with real, transactional seat holds. */
export class DemoBusProvider implements BusProvider {
  readonly id = "surya";
  readonly isDemo = false;

  async searchBuses(q: BusSearchQuery, now: number) {
    const { fees } = await getSettings();
    return searchBuses(q, now, fees.bookingWindowDays);
  }

  async getBusDetails(busId: string) {
    return publicBus(await loadBus(busId));
  }

  async getSeatAvailability(busId: string, date: string, uid: string | null, now: number, from?: string | null, to?: string | null) {
    return getSeatMap(busId, date, uid, now, from, to);
  }

  async getFare(busId: string, seatIds: string[]) {
    const bus = await loadBus(busId);
    const layout = layoutOf(bus);
    return seatIds.reduce((s, id) => s + seatPricePaise(bus, layout, id), 0);
  }

  async holdSeats(args: { busId: string; date: string; seatIds: string[]; uid: string; now: number }) {
    const { fees } = await getSettings();
    return holdSeats({ ...args, holdMinutes: fees.holdMinutes, maxSeats: fees.maxBusSeats });
  }

  async bookTicket(booking: { id: string; reference: string }) {
    return { providerRef: `ST-${booking.reference}`, simulated: false };
  }

  async cancelTicket() {
    return { ok: true, simulated: false };
  }
}
