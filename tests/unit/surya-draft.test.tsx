/** Loading Surya's draft timetable in Admin, and opening flights for booking. */
import { expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { MemoryRouter } from "react-router";
import { suryaDraft } from "@shared/suryaDraft";

const calls = vi.hoisted(() => ({ list: [] as [string, any][], flights: [] as any[] }));
vi.mock("@/pages/admin/AdminApp", () => ({ useCanEdit: () => true }));
vi.mock("@/services/flights", async (load) => ({ ...(await load<object>()), aviation: async (op: string, data?: any) => {
  if (op === "listSuryaFlights") return { flights: calls.flights };
  calls.list.push([op, data]);
  if (op === "loadSuryaDraft") calls.flights = suryaDraft(data.firstDate, data.lastDate);
  return { added: 20, minutes: 70 };
} }));
const { AdminSuryaAirline } = await import("@/pages/admin/AdminSuryaAirline");

it("loads the draft only with dates chosen by staff, and opens a flight only after they confirm", async () => {
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={["/admin/aviation?tab=surya"]}><AdminSuryaAirline /></MemoryRouter>);
  await user.click(await screen.findByRole("button", { name: "Load the draft timetable" }));
  const add = screen.getByRole("button", { name: "Add 20 flights, closed for booking" });
  expect(add).toBeDisabled();
  fireEvent.change(screen.getByLabelText("First date"), { target: { value: "2027-01-15" } });
  fireEvent.change(screen.getByLabelText("Last date"), { target: { value: "2027-03-27" } });
  await user.click(add);
  expect(calls.list).toEqual([["loadSuryaDraft", { firstDate: "2027-01-15", lastDate: "2027-03-27" }]]);
  expect(await screen.findAllByText("Closed")).toHaveLength(20);
  expect(screen.queryByRole("button", { name: "Load the draft timetable" })).toBeNull();
  const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  await user.click(screen.getAllByRole("button", { name: "Open for booking" })[0]!);
  expect(calls.list).toHaveLength(1);
  await user.click(screen.getAllByRole("button", { name: "Open for booking" })[0]!);
  expect(ask.mock.calls[1]![0]).toContain("SURYA 101, BLR to IXE");
  expect(calls.list[1]).toMatchObject(["saveSuryaFlight", { flight: { number: "101", onSale: true }, isNew: false }]);
  await user.click(screen.getByRole("button", { name: "Open all for booking" }));
  expect(calls.list).toHaveLength(2); // not confirmed
  ask.mockReturnValueOnce(true);
  await user.click(screen.getByRole("button", { name: "Open all for booking" }));
  expect(await screen.findByText("20 flights are now open for booking.")).toBeInTheDocument();
  expect(calls.list.slice(2).every(([op, d]) => op === "saveSuryaFlight" && d.flight.onSale && !d.isNew)).toBe(true);
});
