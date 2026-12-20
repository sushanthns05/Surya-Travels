import type { TrainProvider, TrainSearchQuery } from "../types";
import { getSettings } from "../../lib/settings";
import { buildResults, loadTrain, searchTrains, segment } from "../../trains/service";
import { getStation, todayIST, trainForJourney, trainOn, trainSegmentFarePaise, type TrainClass } from "../../shared";
import { getRetimeFrom } from "../../lib/timetable";
import { fail } from "../../lib/errors";

/** Serves Surya Travels' own train timetable and seat inventory from Firestore. */
export class DemoTrainProvider implements TrainProvider {
  readonly id = "surya";
  readonly isDemo = false;

  async searchTrains(q: TrainSearchQuery, now: number) {
    const { fees } = await getSettings();
    return searchTrains(q, now, fees.bookingWindowDays);
  }

  async getTrainDetails(trainId: string, q?: Partial<TrainSearchQuery>, now = Date.now()) {
    const base = await loadTrain(trainId);
    if (!base.active) fail("not-found", "Train not found.");
    const retimeFrom = await getRetimeFrom();
    const train = q?.from && q?.date ? trainForJourney(base, q.from, q.date, retimeFrom) : trainOn(base, todayIST(now), retimeFrom);
    const stops = train.stops.map((s) => ({ ...s, name: getStation(s.code)?.name ?? s.code, city: getStation(s.code)?.city ?? "" }));
    let journey = null;
    if (q?.from && q?.to && q?.date && segment(train, q.from, q.to)) {
      const { fees } = await getSettings();
      const [r] = await buildResults([train], [{ train, from: q.from, to: q.to }], q.date, now, fees.bookingWindowDays);
      journey = r ?? null;
    }
    return {
      id: train.id,
      number: train.number,
      name: train.name,
      type: train.type,
      featured: train.featured === true,
      runningDays: train.runningDays,
      classes: Object.keys(train.classes),
      stops,
      isDemo: train.isDemo,
      provider: train.provider,
      journey,
    };
  }

  async getAvailability(trainId: string, q: TrainSearchQuery, now: number) {
    const d = (await this.getTrainDetails(trainId, q, now)) as { journey: { classes: unknown[] } | null };
    if (!d.journey) fail("failed-precondition", "This train does not run between these stations on the selected date.");
    return d.journey!.classes as never;
  }

  async getFare(trainId: string, q: TrainSearchQuery & { classCode: TrainClass }) {
    const train = await loadTrain(trainId);
    return trainSegmentFarePaise(train, q.classCode, q.from, q.to);
  }

  async bookTicket(booking: { id: string; reference: string }) {
    // Inventory is already reserved transactionally in Firestore; demo bookings carry no railway PNR.
    return { providerRef: `ST-${booking.reference}`, simulated: false };
  }

  async getBookingStatus(providerRef: string) {
    return { status: providerRef.startsWith("ST-") ? "SURYA_BOOKING" : "UNKNOWN", simulated: false };
  }

  async cancelTicket() {
    return { ok: true, simulated: false };
  }
}
