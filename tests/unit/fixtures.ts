import type { BusSearchResult, TrainSearchResult } from "@shared";

const base = Date.UTC(2027, 0, 10, 0, 0) - 330 * 60000; // 2027-01-10 00:00 IST
const at = (hhmm: string, day = 0) => {
  const [h, m] = hhmm.split(":").map(Number);
  return base + day * 86400000 + (h * 60 + m) * 60000;
};

export function train(p: Partial<TrainSearchResult> & { number: string }): TrainSearchResult {
  const departure = p.departure ?? "08:00";
  const arrival = p.arrival ?? "14:00";
  return {
    trainId: `t-${p.number}`, name: `Demo ${p.number}`, type: "Express", from: "SBC", to: "MAS", departure, arrival,
    departureEpoch: at(departure), arrivalEpoch: at(arrival), durationMin: 360, distanceKm: 350, runningDays: [0, 1, 2, 3, 4, 5, 6],
    startDate: "2027-01-10", journeyDate: "2027-01-10", isDemo: true, provider: "demo",
    classes: [{ classCode: "SL", status: "AVAILABLE", count: 40, farePaise: 30000, simulated: true }],
    ...p,
  };
}

export function bus(p: Partial<BusSearchResult> & { busId: string }): BusSearchResult {
  const departure = p.departure ?? "21:00";
  return {
    operatorName: "Demo Travels", fleetNo: "DEMO-1", name: "Demo service", acType: "AC", seatType: "SLEEPER", fromCityId: "bengaluru", toCityId: "chennai",
    date: "2027-01-10", departure, arrival: "05:00", departureEpoch: at(departure), arrivalEpoch: at("05:00", 1), durationMin: 480,
    boardingPoints: [], droppingPoints: [], amenities: [], seatsAvailable: 20, totalSeats: 36, minFarePaise: 90000, rating: null, bookingOpen: true, isDemo: true, provider: "demo",
    ...p,
  };
}
