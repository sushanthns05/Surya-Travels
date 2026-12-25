/** Master list: the customer's family, ticked while booking instead of typed. */
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import type { SavedPassenger } from "@/services/savedPassengers";
import { addPerson, blankPassenger, newPeople, removePerson, seatPerson, splitName, type PassengerRow, type Trip } from "@/utils/masterList";

const h = vi.hoisted(() => ({ people: [] as any[], calls: [] as [string, any][], offer: null as any, user: { uid: "u1", displayName: "Asha Rao", email: "a@example.com" } as any }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: h.user }) }));
vi.mock("@/services/store", async (load) => ({
  ...(await load<object>()),
  getDoc: async () => ({ data: () => ({}) }),
  getDocs: async () => ({ docs: h.people.map(({ id, ...d }) => ({ id, data: () => d })) }),
  addDoc: async (_: unknown, d: any) => { const { updatedAt: _t, ...p } = d; h.calls.push(["add", p]); h.people = [...h.people, { id: `n${h.people.length}`, ...p }]; return { id: `n${h.people.length - 1}` }; },
}));
vi.mock("@/services/api", async (load) => ({
  ...(await load<object>()),
  publicApi: async (op: string) => (op === "getConfig" ? { cancellation: { train: [], bus: [] }, paymentMode: "test", booking: { requireIdProof: true } } : { companies: [] }),
  customerApi: async (op: string, data: any) => { h.calls.push([op, data]); return op === "createBooking" ? { bookingId: "b1" } : { fare: { basePaise: 100, discountPaise: 0, convenienceFeePaise: 0, taxPaise: 0, totalPaise: 100, lines: [] }, coupon: null }; },
}));
vi.mock("@/components/flights/bits", async (load) => ({ ...(await load<object>()), useFlightConfig: () => ({ loading: false, data: { booking: { reason: null } } }) }));
vi.mock("@/services/flights", async (load) => ({ ...(await load<object>()), getOffer: async () => ({ offer: h.offer }), listTravellers: async () => ({ travellers: [] }) }));
const { PassengerForm } = await import("@/components/booking/PassengerForm");
const { CheckoutPage } = await import("@/pages/checkout/CheckoutPage");
const { MasterListTab } = await import("@/pages/account/MasterListTab");
const { useMasterList } = await import("@/services/savedPassengers");

const asha: SavedPassenger = { id: "a", name: "Asha Rao", age: 30, bornOn: "1996-05-01", gender: "F", relation: "SELF", berthPreference: "LOWER", nationality: "Indian", idProof: { type: "PAN", last4: "123A" } };
const ravi: SavedPassenger = { id: "r", name: "Ravi Rao", age: 34, gender: "M", relation: "SPOUSE", berthPreference: "UPPER", idProof: { type: "AADHAAR", last4: "9876" } };
const kid: SavedPassenger = { id: "k", name: "Meera Rao", age: 4, bornOn: "2021-12-28", gender: "F", relation: "CHILD" };
const trip: Trip = { date: "2026-12-30", max: 2 };
beforeEach(() => { h.people = [kid, ravi, asha]; h.calls = []; h.user = { uid: "u1", displayName: "Asha Rao", email: "a@example.com" }; sessionStorage.clear(); });

describe("filling passengers", () => {
  it("uses the empty row first, then adds rows up to the limit", () => {
    const one = addPerson([blankPassenger()], asha, trip)!;
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ name: "Asha Rao", age: 30, gender: "F", berthPreference: "LOWER", savedId: "a" });
    const two = addPerson(one, kid, trip)!;
    expect(two[1]).toMatchObject({ name: "Meera Rao", age: 5 }); // turns 5 before the journey
    expect(addPerson(two, ravi, trip)).toBeNull();
    expect(removePerson(removePerson(two, "a", trip), "k", trip)).toEqual([blankPassenger()]);
  });
  it("keeps every seat on a bus, and men out of seats for women", () => {
    const bus: Trip = { date: trip.date, max: 6, fixedCount: true, ladiesSeats: ["L2"] };
    const seats: PassengerRow[] = [blankPassenger("S1"), { ...blankPassenger("L2"), gender: "F" }];
    const women = addPerson(seats, asha, bus)!;
    expect(women.map((r) => [r.seatId, r.savedId])).toEqual([["S1", undefined], ["L2", "a"]]);
    const both = addPerson(women, ravi, bus)!;
    expect(both.map((r) => [r.seatId, r.savedId])).toEqual([["S1", "r"], ["L2", "a"]]);
    expect(addPerson(both, kid, bus)).toBeNull();
    expect(addPerson([seats[1]!], ravi, bus)).toBeNull();
    expect(seatPerson(both, 0, asha, bus).map((r) => [r.seatId, r.savedId])).toEqual([["S1", "a"], ["L2", "r"]]);
    expect(removePerson(both, "a", bus)[1]).toMatchObject({ seatId: "L2", name: "", gender: "F" });
  });
  it("finds typed passengers who are not on the list", () => {
    const typed = (name: string) => ({ ...blankPassenger(), name });
    expect(newPeople([typed("New Person"), typed("new person"), typed(" asha rao "), typed(""), { ...typed("Ravi R"), savedId: "r" }], [asha]).map((p) => p.name)).toEqual(["New Person"]);
    expect([splitName("Asha Devi Rao"), splitName("Asha")]).toEqual([{ givenName: "Asha Devi", familyName: "Rao" }, { givenName: "Asha", familyName: "" }]);
  });
});

function Form({ mode = "train" }: { mode?: "train" | "bus" }) {
  const list = useMasterList();
  const [rows, setRows] = useState<PassengerRow[]>(mode === "bus" ? [blankPassenger("S1"), blankPassenger("S2")] : [blankPassenger()]);
  return <PassengerForm rows={rows} onChange={setRows} contact={{ phone: "", email: "" }} onContactChange={() => {}} errors={{}} mode={mode} max={2} cls={mode === "train" ? "SL" : undefined} fixedCount={mode === "bus"} date="2026-12-30" list={list} />;
}
describe("on the booking form", () => {
  it("fills in whoever is ticked, the customer first in the list", async () => {
    const user = userEvent.setup();
    render(<Form />);
    const boxes = await screen.findAllByRole("checkbox");
    expect(boxes.map((b) => b.closest("label")!.textContent)).toEqual([expect.stringContaining("Asha Rao"), expect.stringContaining("Ravi Rao"), expect.stringContaining("Meera Rao")]);
    await user.click(boxes[0]!);
    await user.click(boxes[1]!);
    expect(screen.getAllByLabelText("Full name").map((i) => (i as HTMLInputElement).value)).toEqual(["Asha Rao", "Ravi Rao"]);
    expect(screen.getAllByLabelText("Berth preference").map((i) => (i as HTMLSelectElement).value)).toEqual(["LOWER", "UPPER"]);
    expect(boxes[2]).toBeDisabled(); // full
    await user.click(boxes[0]!);
    expect(screen.getAllByLabelText("Full name")).toHaveLength(1);
    // Typing another name over it unticks the person.
    await user.type(screen.getByLabelText("Full name"), "x");
    expect(boxes[1]).not.toBeChecked();
  });
  it("lets a bus passenger be moved to another seat", async () => {
    const user = userEvent.setup();
    render(<Form mode="bus" />);
    await user.click((await screen.findAllByRole("checkbox"))[0]!);
    await user.selectOptions(screen.getAllByLabelText("Who sits here?")[1]!, "a");
    expect(screen.getAllByLabelText("Full name").map((i) => (i as HTMLInputElement).value)).toEqual(["", "Asha Rao"]);
  });
  it("shows no list while signed out", async () => {
    h.user = null;
    render(<Form />);
    await waitFor(() => expect(screen.getByLabelText("Full name")).toBeInTheDocument());
    expect(screen.queryByText("Your master list")).toBeNull();
  });
  it("adds someone new without leaving the booking, and ticks them", async () => {
    h.people = [];
    const user = userEvent.setup();
    render(<Form />);
    await user.click(await screen.findByRole("button", { name: "Add to master list" }));
    const box = within(screen.getByRole("dialog"));
    expect(box.getByLabelText(/Full name/)).toHaveValue("Asha Rao"); // starts with the customer
    expect(box.getByLabelText("Relationship")).toHaveValue("SELF");
    await user.click(box.getByRole("button", { name: "Save" }));
    expect(box.getByText("Select a gender")).toBeInTheDocument();
    expect(box.getByText("Enter a date of birth or an age")).toBeInTheDocument();
    expect(h.calls).toEqual([]);
    await user.selectOptions(box.getByLabelText("Gender"), "F");
    await user.type(box.getByLabelText(/Or age/), "30");
    await user.selectOptions(box.getByLabelText("Berth preference"), "LOWER");
    await user.click(box.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("checkbox", { name: /Asha Rao/ })).toBeChecked();
    expect(h.calls).toEqual([["add", { name: "Asha Rao", age: 30, bornOn: null, gender: "F", relation: "SELF", berthPreference: "LOWER", nationality: "Indian", idProof: null }]]);
  });
});

describe("at checkout", () => {
  const draft = { mode: "train", trainId: "t1", trainNumber: "1", trainName: "Test", from: "SBC", to: "MYS", date: "2026-12-30", classCode: "SL", departure: "06:00", arrival: "09:00", durationMin: 180, farePerAdultPaise: 100, availabilityLabel: "", contact: { phone: "9876543210", email: "a@example.com" }, idempotencyKey: "key-12345678", isDemo: false };
  const open = (passengers: PassengerRow[], extra = {}) => {
    sessionStorage.setItem("st.draft.train", JSON.stringify({ ...draft, passengers, ...extra }));
    render(<MemoryRouter initialEntries={["/checkout/train"]}><Routes><Route path="/checkout/:bookingType" element={<CheckoutPage />} /><Route path="/payment/:id" element={<p>Payment page</p>} /></Routes></MemoryRouter>);
  };
  const ticked = (p: SavedPassenger) => addPerson([blankPassenger()], p, { ...trip, max: 6 })!;
  it("fills in the photo ID of whoever carries it, and changes it with them", async () => {
    const user = userEvent.setup();
    open(ticked(asha));
    await waitFor(() => expect(screen.getByLabelText("Last 4 characters")).toHaveValue("123A"));
    expect(screen.getByLabelText("ID type")).toHaveValue("PAN");
    await user.click(screen.getByRole("checkbox", { name: /Asha Rao/ }));
    await user.click(screen.getByRole("checkbox", { name: /Ravi Rao/ }));
    await waitFor(() => expect(screen.getByLabelText("Last 4 characters")).toHaveValue("9876"));
  });
  it("never replaces a photo ID typed by hand", async () => {
    open(ticked(asha), { idProof: { type: "PASSPORT", last4: "5555" } });
    await screen.findByRole("checkbox", { name: /Asha Rao/ });
    expect(screen.getByLabelText("Last 4 characters")).toHaveValue("5555");
  });
  it("saves typed passengers only when asked to, and sends nothing extra with the booking", async () => {
    const user = userEvent.setup();
    open([...ticked(asha), { ...blankPassenger(), name: "New Person", age: 40, gender: "M", berthPreference: "UPPER" }]);
    const save = await screen.findByRole("checkbox", { name: "Save New Person to my master list for next time" });
    expect(save).not.toBeChecked();
    await user.click(save);
    await user.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await user.click(await screen.findByRole("button", { name: "Continue to payment" }));
    expect(await screen.findByText("Payment page")).toBeInTheDocument();
    const sent = h.calls.find(([op]) => op === "createBooking")![1];
    expect(sent.passengers.map((p: object) => "savedId" in p || "seatId" in p)).toEqual([false, false]);
    expect(sent.idProof).toEqual({ type: "PAN", last4: "123A" });
    expect(h.calls.filter(([op]) => op === "add").map(([, p]) => [p.name, p.age, p.berthPreference])).toEqual([["New Person", 40, "UPPER"]]);
  });
});

it("shows the list in the account, and asks for a missing date of birth", async () => {
  render(<MasterListTab />);
  expect(await screen.findByText("Asha Rao")).toBeInTheDocument();
  expect(screen.getAllByText("Add a date of birth, so the age stays right.")).toHaveLength(1);
  expect(screen.getByText(/Berth: Lower · PAN card ••123A/)).toBeInTheDocument();
});

it("fills a flight passenger from the list, and leaves out what the list can't know", async () => {
  h.people = [{ ...asha, name: "Asha Devi Rao" }, { ...ravi, nationality: "Nepali" }];
  const point = (iata: string) => ({ iata, name: iata, city: iata, countryCode: "IN", terminal: null });
  const carrier = { iata: "SY", name: "Surya", logo: null };
  const segment = { id: "g", from: point("BLR"), to: point("DEL"), departLocal: "2027-01-06T06:00:00", arriveLocal: "2027-01-06T09:00:00", departEpoch: 1, arriveEpoch: 2, durationMin: 180, marketing: carrier, operating: carrier, flightNumber: "1", aircraft: null, cabin: null, checkedBags: null, cabinBags: null };
  h.offer = { id: "o", provider: "surya", live: true, expiresAt: Date.now() + 600_000, owner: carrier, slices: [{ id: "s", from: point("BLR"), to: point("DEL"), durationMin: 180, fareBrand: null, segments: [segment] }], total: { amount: "100", currency: "INR" }, base: null, inr: { totalPaise: 10000, basePaise: null, taxPaise: null, serviceFeePaise: 0, rate: 1, rateSetAt: null }, passengers: [{ id: "p1", type: "adult" }], services: [], refund: { allowed: false, penalty: null }, change: { allowed: false, penalty: null }, tax: null, requiresInstantPayment: true, documentsRequired: false, documentTypes: [] };
  const { FlightBookPage } = await import("@/pages/flights/BookingPages");
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={["/flights/book/o"]}><Routes><Route path="/flights/book/:offerId" element={<FlightBookPage />} /></Routes></MemoryRouter>);
  const pick = await screen.findByLabelText("Use a saved passenger");
  await user.selectOptions(pick, await screen.findByRole("option", { name: "Asha Devi Rao" }));
  const value = (label: RegExp) => (screen.getByLabelText(label) as HTMLInputElement).value;
  expect([value(/First and middle/), value(/Last name/), value(/Date of birth/), value(/Gender/), value(/^Nationality/), value(/^Title/)]).toEqual(["Asha Devi", "Rao", "1996-05-01", "f", "IN", ""]);
  await user.selectOptions(pick, "Ravi Rao");
  expect([value(/First and middle/), value(/Date of birth/), value(/Gender/), value(/^Nationality/), value(/^Title/)]).toEqual(["Ravi", "", "m", "", "mr"]);
  await user.selectOptions(pick, "Type the details");
  expect(value(/First and middle/)).toBe("");
});
