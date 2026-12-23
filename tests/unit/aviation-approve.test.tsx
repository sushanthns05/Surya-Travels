/** Approving a flight payment in Admin: easy to find, only after a question, and only for staff who may. */
import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";

const h = vi.hoisted(() => ({ canEdit: true, status: "PAYMENT_REVIEW", calls: [] as [string, any][] }));
vi.mock("@/pages/admin/AdminApp", () => ({ useCanEdit: () => h.canEdit }));
vi.mock("@/services/flights", async (load) => ({ ...(await load<object>()), aviation: async (op: string, data?: any) => {
  const row = { id: "booking1", reference: "STF-TEST01", status: h.status, airline: "Surya Airlines", route: "BLR-ICN", departEpoch: 1_798_000_000_000, passengers: 1, totalPaise: 2_834_900, airlinePnr: null, upiUtr: "123456789012" };
  if (op === "listAviationBookings") return { total: 2, bookings: [row, { ...row, id: "booking2", reference: "STF-TEST02", status: "CONFIRMED" }] };
  if (op === "listAviationMoney") return { payments: [{ reference: "STF-TEST01", bookingId: "booking1", provider: "upi_direct", amountPaise: 2_834_900, status: "AWAITING_VERIFICATION", at: 1 }], refunds: [] };
  if (op === "getAviationBooking") return { booking: { ...row, fare: { totalPaise: 2_834_900 }, contact: { email: "a@example.com", phone: "1" }, offer: { slices: [] }, passengers: [] }, supplier: { orderId: null, live: true, orderAttempt: null, review: null, syncedAt: null }, payments: [{ provider: "upi_direct", amountPaise: 2_834_900, status: h.status === "PAYMENT_REVIEW" ? "AWAITING_VERIFICATION" : "CAPTURED", utr: "123456789012", paymentId: "upi_123456789012" }], refunds: [], notices: [] };
  if (op === "reviewFlightUpi") { h.calls.push([op, data]); h.status = data.decision === "approve" ? "CONFIRMED" : "AWAITING_PAYMENT"; return { status: h.status }; }
  return new Promise(() => undefined); // the overview, which these tests leave at once
} }));
const { AdminAviation } = await import("@/pages/admin/AdminAviation");
const open = async (tab: string) => { const user = userEvent.setup(); render(<MemoryRouter initialEntries={["/admin/aviation"]}><AdminAviation /></MemoryRouter>); await user.click(screen.getByRole("tab", { name: tab })); return user; };
beforeEach(() => { h.canEdit = true; h.status = "PAYMENT_REVIEW"; h.calls = []; vi.restoreAllMocks(); });

it("approves from the list of bookings, after staff confirm the amount and the UTR", async () => {
  const user = await open("Bookings");
  await user.click(await screen.findByRole("button", { name: "Approve payment" })); // one: the other booking is already confirmed
  const panel = await screen.findByRole("region", { name: "Approve payment" });
  expect(panel).toHaveTextContent("₹28,349");
  expect(panel).toHaveTextContent("123456789012");
  const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  await user.click(within(panel).getByRole("button", { name: "Approve payment" }));
  expect(h.calls).toEqual([]);
  await user.click(within(panel).getByRole("button", { name: "Approve payment" }));
  expect(ask.mock.calls[1]![0]).toMatch(/28,349.*123456789012/);
  expect(await screen.findByText("Payment approved. Booking: Confirmed by the airline.")).toBeInTheDocument();
  expect(h.calls).toEqual([["reviewFlightUpi", { id: "booking1", decision: "approve" }]]);
  expect(screen.queryByRole("region", { name: "Approve payment" })).toBeNull();
});
it("opens the same booking from the payments, and sends the reason when rejected", async () => {
  const user = await open("Payments and refunds");
  await user.click(await screen.findByRole("button", { name: "Approve payment" }));
  const panel = await screen.findByRole("region", { name: "Approve payment" });
  await user.type(within(panel).getByRole("textbox"), "Not in the account");
  vi.spyOn(window, "confirm").mockReturnValue(true);
  await user.click(within(panel).getByRole("button", { name: "Reject payment" }));
  expect(await screen.findByText(/Payment rejected/)).toBeInTheDocument();
  expect(h.calls).toEqual([["reviewFlightUpi", { id: "booking1", decision: "reject", note: "Not in the account" }]]);
});
it("shows support staff that a payment waits, without the buttons", async () => {
  h.canEdit = false;
  const user = await open("Bookings");
  expect(await screen.findByText("Payment to approve")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Approve payment" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "STF-TEST01" }));
  expect(await screen.findByText(/Only an operations admin or super admin/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Approve payment" })).toBeNull();
});
