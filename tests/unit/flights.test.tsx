import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider, type RouteObject } from "react-router";
import { greatCircle, unwrap } from "@/components/flights/geo";
import { paramsToSearch, searchToParams } from "@/services/flights";
import { flightSearchSchema, type FlightConfig, type FlightOffer, type FlightSearch } from "@shared/flights";

const auth = vi.hoisted(() => ({ state: { user: null as unknown, role: null as string | null, initializing: false } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth.state }));
const server = vi.hoisted(() => ({ answer: (_op: string, _data: any): unknown => ({}), asked: [] as string[] }));
vi.mock("@/services/api", async (load) => ({ ...(await load<object>()), publicApi: async (op: string, data: unknown) => { server.asked.push(op); return server.answer(op, data); } }));
vi.mock("@/components/flights/FlightMap", () => ({ default: ({ planes }: { planes?: { id: string }[] }) => <div data-testid="map">{planes?.length ?? 0}</div> }));
const { FlightResultsPage } = await import("@/pages/flights/SearchPages");
const { FlightStatusPage, LiveTrackerPage } = await import("@/pages/flights/TrackingPages");

const airport = (iata: string) => ({ iata, icao: null, name: `${iata} airport`, city: iata, countryCode: "IN", country: "India", lat: 0, lon: 0, elevationFt: null, timeZone: "Asia/Kolkata", size: "large" });
const config = (o: Partial<FlightConfig> = {}): FlightConfig => ({ booking: { provider: null, ready: false, canBook: false, reason: "x", testMode: false, onlySurya: false }, tracking: { provider: null, ready: false, onlySurya: false, reason: "x" }, map: { provider: "openfreemap", style: "s", mapboxToken: null }, setup: [], ...o });
const offer = (id: string, rupees: number, airline: string): FlightOffer => {
  const p = (iata: string) => ({ iata, name: iata, city: iata, countryCode: "IN", terminal: null });
  const c = { iata: airline, name: `Airline ${airline}`, logo: null };
  return { id, provider: "p", live: true, expiresAt: Date.now() + 1e6, owner: c, total: { amount: String(rupees), currency: "INR" }, base: null, tax: null, inr: { totalPaise: rupees * 100, basePaise: null, taxPaise: null, serviceFeePaise: 0, rate: 1, rateSetAt: null }, refund: { allowed: null, penalty: null }, change: { allowed: null, penalty: null }, requiresInstantPayment: true, documentsRequired: false, documentTypes: [], passengers: [{ id: "p", type: "adult", age: null }], services: [], slices: [{ id: "s", from: p("BLR"), to: p("DEL"), durationMin: 165, fareBrand: null, segments: [{ id: "g", from: p("BLR"), to: p("DEL"), departLocal: "2027-03-10T10:00", arriveLocal: "2027-03-10T12:45", departEpoch: 1, arriveEpoch: 2, durationMin: 165, marketing: c, operating: c, flightNumber: `${airline}1`, aircraft: null, cabin: "economy", checkedBags: null, cabinBags: 1 }] }] };
};
const show = (element: React.ReactNode, at: string, more: RouteObject[] = []) => render(<RouterProvider router={createMemoryRouter([{ path: at.split("?")[0]!, element }, ...more], { initialEntries: [at] })} />);
let cfg = config();
let extra: (op: string, data: any) => unknown = () => ({});
beforeEach(async () => {
  auth.state.role = `r${Math.random()}`; // a new person, so the page asks for the set-up again
  cfg = config();
  extra = () => ({});
  server.asked = [];
  server.answer = (op, d) => (op === "flightConfig" ? cfg : op === "getAirports" ? { airports: d.codes.map(airport) } : extra(op, d));
});
const RESULTS = "/flights/search?f=BLR-DEL-2027-03-10&a=1";

describe("the search in the address", () => {
  it("comes back unchanged", () => {
    const q: FlightSearch = { slices: [{ from: "BLR", to: "DXB", date: "2027-03-10" }, { from: "DXB", to: "BLR", date: "2027-03-20" }], adults: 2, childAges: [5, 11], infants: 1, cabin: "business", maxStops: 0 };
    expect(flightSearchSchema.parse(paramsToSearch(searchToParams(q)))).toEqual(q);
    expect(flightSearchSchema.safeParse(paramsToSearch(new URLSearchParams("f=<script>"))).success).toBe(false);
  });
});

describe("map lines", () => {
  it("cross the 180° meridian without going round the world", () => {
    expect(unwrap([[179, 0], [-179, 0], [178, 0]])).toEqual([[179, 0], [181, 0], [178, 0]]);
    const line = greatCircle([139.8, 35.5], [-122.4, 37.6]);
    expect(Math.max(...line.slice(1).map((p, i) => Math.abs(p[0] - line[i]![0])))).toBeLessThan(10);
  });
});

describe("without providers", () => {
  it("search says so and shows no flights or prices", async () => {
    show(<FlightResultsPage />, RESULTS);
    expect(await screen.findByText("No flights are open for booking yet")).toBeInTheDocument();
    expect(server.asked).not.toContain("searchFlights");
    expect(document.body.textContent).not.toMatch(/₹/);
  });
  it("status and the live map say so, and the setup steps stay in Admin", async () => {
    cfg = config({ setup: [{ feature: "Live tracking and flight status", steps: ["Get a key"] }] });
    show(<FlightStatusPage />, "/flights/status?flight=AI101");
    expect(await screen.findByText("Live flight data is not connected yet")).toBeInTheDocument();
    expect(screen.queryByText("Get a key")).toBeNull();
    show(<LiveTrackerPage />, "/flights/live");
    expect((await screen.findByTestId("map")).textContent).toBe("0");
    expect(server.asked).not.toContain("trackFlight");
  });
});

describe("flight status", () => {
  it("tells flights of the same number apart by their date, at each airport", async () => {
    cfg = config({ tracking: { provider: "Surya Airlines", ready: true, onlySurya: true, reason: null } });
    const none = { scheduled: null, estimated: null, actual: null };
    const place = (iata: string, timeZone: string) => ({ iata, icao: null, name: iata, city: iata, timeZone, lat: 0, lon: 0, terminal: null, gate: null });
    const flight = (day: string) => ({ id: `surya-1037-${day}`, ident: "SURYA1037", flightNumber: "SURYA 1037", airline: { iata: "SURYA", icao: null, name: "Surya Airlines" }, registration: null, aircraftType: null, origin: place("BLR", "Asia/Kolkata"), destination: place("ICN", "Asia/Seoul"), gateOut: { ...none, scheduled: Date.parse(`${day}T19:10:00+05:30`) }, takeOff: none, landing: none, gateIn: { ...none, scheduled: Date.parse(`${day}T19:10:00+05:30`) + 440 * 60_000 }, departureDelayMin: null, arrivalDelayMin: null, state: "SCHEDULED", statusText: "Scheduled", progressPercent: null, baggageClaim: null, position: null });
    extra = (op) => (op === "trackFlight" ? { flights: [flight("2026-12-26"), flight("2026-12-29")], fetchedAt: Date.now(), stale: false, source: "Surya Airlines operations", now: Date.now(), onlySurya: true } : {});
    show(<FlightStatusPage />, "/flights/status?flight=SURYA1037");
    const [a, b] = await screen.findAllByRole("link", { name: /SURYA 1037/ });
    expect(a).toHaveTextContent(/Departs19:10Sat,? 26 DecArrives06:00Sun,? 27 Dec/);
    expect(b).toHaveTextContent(/Departs19:10Tue,? 29 Dec/);
  });
});

describe("results", () => {
  beforeEach(() => { cfg = config({ booking: { provider: "Duffel", ready: true, canBook: true, reason: null, testMode: false, onlySurya: false } }); });
  it("filter by the airlines that are really there, and ask the airline again before going on", async () => {
    const [a, b] = [offer("off_a", 5000, "AA"), offer("off_b", 4000, "BB")];
    extra = (op, d) => (op === "searchFlights" ? { offers: [a, b], searchedAt: 1, source: "duffel", testMode: false, onlySurya: false } : op === "getFlightOffer" ? { offer: { ...(d.offerId === "off_a" ? a : b), inr: { ...a.inr!, totalPaise: 510_000 } }, now: 1 } : {});
    show(<FlightResultsPage />, RESULTS, [{ path: "/flights/book/:id", element: <p>booking page</p> }]);
    expect(await screen.findAllByRole("article")).toHaveLength(2);
    await userEvent.click(screen.getByRole("checkbox", { name: /Airline AA/ }));
    expect(screen.getAllByRole("article")).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Select" }));
    expect(await screen.findByText(/changed this price to ₹5,100/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Select" })); // now at the price that was shown
    expect(await screen.findByText("booking page")).toBeInTheDocument();
  });
  it("offer the nearest dates when the day has no flight, and move a return only if it must", async () => {
    const dates = [{ date: "2027-03-12", fromPaise: 2_834_900 }, { date: "2027-03-16", fromPaise: 2_834_900 }];
    extra = (op, d) => (op !== "searchFlights" ? {} : { offers: d.slices[0].date === "2027-03-10" ? [] : [offer("sa_a", 1, "S")], otherDates: [{ slice: 0, dates }], searchedAt: 1, source: "surya", testMode: false, onlySurya: true });
    const asked: any[] = []; const plain = extra; extra = (op, d) => { if (op === "searchFlights") asked.push(d.slices.map((s: any) => s.date)); return plain(op, d); };
    show(<FlightResultsPage />, "/flights/search?f=BLR-ICN-2027-03-10_ICN-BLR-2027-03-14&a=1");
    expect(await screen.findByText("No flights with seats on Wed, 10 Mar")).toBeInTheDocument();
    expect(screen.queryByText("No flights found")).toBeNull();
    expect(screen.getByRole("button", { name: /Fri, 12 Mar.*₹28,349/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Tue, 16 Mar/ }));
    expect(await screen.findAllByRole("article")).toHaveLength(1);
    expect(asked.at(-1)).toEqual(["2027-03-16", "2027-03-20"]);
  });
  it("show an error, and nothing in its place", async () => {
    extra = (op) => { if (op === "searchFlights") throw new Error("The airline system did not answer. Please try again."); return {}; };
    show(<FlightResultsPage />, RESULTS);
    expect(await screen.findByText("We could not get fares")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryAllByRole("article")).toHaveLength(0));
  });
});
