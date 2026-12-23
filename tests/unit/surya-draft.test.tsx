/** Loading Surya's draft timetable in Admin, and opening flights for booking. */
import { beforeAll, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { MemoryRouter } from "react-router";
import { suryaDraft } from "@shared/suryaDraft";

const calls = vi.hoisted(() => ({ list: [] as [string, any][], flights: [] as any[] }));
vi.mock("@/pages/admin/AdminApp", () => ({ useCanEdit: () => true }));
vi.mock("@/services/flights", async (load) => ({ ...(await load<object>()), aviation: async (op: string, data?: any) => {
  if (op === "listSuryaFlights") return { flights: calls.flights };
  calls.list.push([op, data]);
  if (op === "loadSuryaDraft") calls.flights = [...calls.flights, ...suryaDraft(data.firstDate, data.lastDate, data.region)];
  if (op === "openSuryaFlights") calls.flights = calls.flights.map((f) => (data.numbers.includes(f.number) ? { ...f, onSale: data.open } : f));
  return { added: 20, changed: data?.numbers?.length, minutes: 70 };
} }));
const { AdminSuryaAirline } = await import("@/pages/admin/AdminSuryaAirline");

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T10:00:00+05:30") }); });

it("loads the draft only with dates chosen by staff, and opens a flight only after they confirm", async () => {
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={["/admin/aviation?tab=surya"]}><AdminSuryaAirline /></MemoryRouter>);
  await user.click(await screen.findByRole("button", { name: "Load the draft timetable" }));
  await user.selectOptions(screen.getByLabelText("Region"), "India");
  const add = screen.getByRole("button", { name: "Add 20 flights, closed for booking" });
  expect(screen.getByLabelText("First date")).toHaveValue("2026-12-25");
  fireEvent.change(screen.getByLabelText("Last date"), { target: { value: "" } });
  expect(add).toBeDisabled();
  fireEvent.change(screen.getByLabelText("First date"), { target: { value: "2027-01-15" } });
  fireEvent.change(screen.getByLabelText("Last date"), { target: { value: "2027-03-27" } });
  await user.click(add);
  expect(calls.list).toEqual([["loadSuryaDraft", { region: "India", firstDate: "2027-01-15", lastDate: "2027-03-27" }]]);
  expect(await screen.findAllByText("Closed")).toHaveLength(20);
  const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  await user.click(screen.getAllByRole("button", { name: "Open for booking" })[0]!);
  expect(calls.list).toHaveLength(1);
  await user.click(screen.getAllByRole("button", { name: "Open for booking" })[0]!);
  expect(ask.mock.calls[1]![0]).toContain("SURYA 101, BLR to IXE");
  expect(calls.list[1]).toMatchObject(["saveSuryaFlight", { flight: { number: "101", onSale: true }, isNew: false }]);
  // The buttons work on the flights the search box leaves in the list.
  await user.type(screen.getByLabelText("Find flights"), "mangaluru");
  await user.click(screen.getByRole("button", { name: "Open 6 for booking" }));
  expect(calls.list).toHaveLength(2); // not confirmed
  ask.mockReturnValueOnce(true);
  await user.click(screen.getByRole("button", { name: "Open 6 for booking" }));
  expect(await screen.findByText("6 flights are now open for booking.")).toBeInTheDocument();
  expect(calls.list[2]).toEqual(["openSuryaFlights", { numbers: ["101", "102", "103", "104", "211", "212"], open: true }]);
  expect(screen.getByRole("button", { name: "Close 6" })).toBeInTheDocument();
}, 20_000); // a long table on a busy computer

it("loads every region one after another, and shows a long list in parts", async () => {
  calls.list = [];
  calls.flights = [];
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={["/admin/aviation?tab=surya"]}><AdminSuryaAirline /></MemoryRouter>);
  await user.click(await screen.findByRole("button", { name: "Load the draft timetable" }));
  await user.click(screen.getByRole("button", { name: "Add 376 flights, closed for booking" }));
  expect(await screen.findByText("50 of 376 flights")).toBeInTheDocument();
  expect(calls.list.map(([, d]) => d.region)).toEqual(["India", "Asia", "Europe", "Africa", "Americas", "Oceania"]);
  expect(screen.queryByRole("button", { name: "Load the draft timetable" })).toBeNull();
  await user.type(screen.getByLabelText("Find flights"), "peru");
  expect(screen.getAllByText("Closed")).toHaveLength(2);
}, 20_000);
