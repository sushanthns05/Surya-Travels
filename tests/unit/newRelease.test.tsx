/** A page left open while a new version is published: it refreshes once and then does what was asked. */
import { StrictMode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { RouteErrorPage } from "@/app/RouteErrorPage";
import { isOldPage, orRefresh, page } from "@/app/newRelease";

const h = vi.hoisted(() => ({ old: true, saved: [] as string[] }));
const GONE = "Failed to fetch dynamically imported module: https://suryatravels.web.app/assets/jspdf.es.min-old.js";
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { uid: "u" }, role: null, initializing: false }) }));
vi.mock("@shared/flightTicketPdf", () => ({ buildFlightTicket: () => { if (h.old) throw new Error(GONE); return { save: (n: string) => h.saved.push(n) }; } }));
vi.mock("@/services/flights", async (load) => ({ ...(await load<object>()), getFlightBooking: async () => ({ now: 1, booking: booking }) }));
const point = (iata: string) => ({ iata, name: iata, city: iata, countryCode: "IN", terminal: null });
const segment = { id: "1037_2026-12-26", from: point("BLR"), to: point("ICN"), departLocal: "2026-12-26T19:10", arriveLocal: "2026-12-27T06:00", departEpoch: 5, arriveEpoch: 9, durationMin: 440, marketing: { iata: "SURYA", name: "Surya Airlines", logo: null }, operating: { iata: "SURYA", name: "Surya Airlines", logo: null }, flightNumber: "SURYA 1037", aircraft: null, cabin: "economy", checkedBags: 1, cabinBags: 1 };
const booking = { id: "b1", reference: "STF-TEST01", status: "CONFIRMED", paymentStatus: "PAID", ticketed: true, airlinePnr: "ABC123", refund: null, freeCancelUntil: null, scheduleChange: null, failureReason: null, passengers: [{ name: "Asha Rao", type: "adult", document: null, ticketNumber: "SURYA-ABC123-1" }], contact: { email: "a@example.com", phone: "1" }, fare: { basePaise: 1, taxPaise: 1, serviceFeePaise: 0, servicesPaise: 0, totalPaise: 2 }, offer: { id: "sa_x", provider: "surya", owner: { iata: "SURYA", name: "Surya Airlines", logo: null }, slices: [{ id: "s", from: point("BLR"), to: point("ICN"), durationMin: 440, fareBrand: null, segments: [segment] }], conditions: {}, refund: { allowed: true, penalty: null }, change: { allowed: false, penalty: null }, passengers: [], services: [] } };
const { FlightBookingPage } = await import("@/pages/flights/BookingPages");
const reload = vi.fn();
beforeEach(() => { sessionStorage.clear(); reload.mockClear(); page.reload = reload; h.old = true; h.saved = []; });
const open = () => render(<StrictMode><RouterProvider router={createMemoryRouter([{ path: "/flights/booking/:id", element: <FlightBookingPage /> }], { initialEntries: ["/flights/booking/b1"] })} /></StrictMode>);

it("knows the messages of all browsers, and no others", () => {
  for (const m of [GONE, "error loading dynamically imported module: x", "Importing a module script failed.", "'text/html' is not a valid JavaScript MIME type."]) expect(isOldPage(new TypeError(m))).toBe(true);
  expect(isOldPage(new Error("The airline has not issued this ticket yet."))).toBe(false);
});
it("refreshes once, never again and again, and passes other faults on", async () => {
  const gone = async () => { throw new TypeError(GONE); };
  void orRefresh("ticket:b1", gone);
  await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  await expect(orRefresh("ticket:b1", gone)).rejects.toThrow("Check your internet connection");
  await expect(orRefresh("ticket:b1", async () => { throw new Error("other"); })).rejects.toThrow("other");
  expect(reload).toHaveBeenCalledTimes(1);
});
it("downloads the ticket by itself after the refresh, once, and links to the flight that was booked", async () => {
  sessionStorage.setItem("surya-resume", `${Date.now()}|ticket:b1`);
  h.old = false;
  const { unmount } = open();
  await waitFor(() => expect(h.saved).toEqual(["SuryaTravels-STF-TEST01.pdf"]), { timeout: 15_000 });
  expect(screen.getByRole("link", { name: /Track SURYA 1037/ })).toHaveAttribute("href", "/flights/live/surya-1037-2026-12-26");
  unmount();
  open();
  await userEvent.click(await screen.findByRole("button", { name: "Download e-ticket" }));
  await waitFor(() => expect(h.saved).toHaveLength(2), { timeout: 15_000 });
}, 40_000);
it("does not download an old request or another booking's ticket", async () => {
  h.old = false;
  for (const x of [`${Date.now() - 600_000}|ticket:b1`, `${Date.now()}|ticket:b2`]) { sessionStorage.setItem("surya-resume", x); const { unmount } = open(); await screen.findByRole("button", { name: "Download e-ticket" }); unmount(); }
  expect(h.saved).toEqual([]);
});
it("refreshes a page that cannot be opened, and explains itself if that does not help", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const broken = () => createMemoryRouter([{ path: "/", element: <p />, loader: () => { throw new TypeError(GONE); }, errorElement: <RouteErrorPage />, HydrateFallback: () => null }]);
  const { unmount } = render(<RouterProvider router={broken()} />);
  await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  expect(screen.queryByText("This page could not be opened")).toBeNull();
  unmount();
  render(<RouterProvider router={broken()} />);
  expect(await screen.findByText("This page could not be opened")).toBeInTheDocument();
  expect(document.body.textContent).not.toContain("assets/");
  expect(reload).toHaveBeenCalledTimes(1);
});
