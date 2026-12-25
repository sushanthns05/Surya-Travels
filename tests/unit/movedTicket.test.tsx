import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, it, vi } from "vitest";

const HOUR = 3_600_000;
const seat = (berth: number, was: number) => ({ status: "CNF", coach: "S1", berth, berthType: "MB", label: `CNF / S1 / ${berth} / MB`, bookingLabel: `CNF / S5 / ${was} / MB` });
const booking = {
  id: "b1", mode: "train", status: "CONFIRMED", paymentStatus: "PAID", isDemo: false, reference: "ST-1", pnr: "4512345678", uid: "u1", freeCancel: true,
  journey: { trainId: "st-14109", trainNumber: "14109", trainName: "Surya Eshwar Express", from: "SBC", fromName: "KSR Bengaluru City Jn", to: "BYNR", toName: "Byndoor", startDate: "2026-12-28", journeyDate: "2026-12-28", departure: "18:50", arrival: "03:35", departureEpoch: Date.now() + 48 * HOUR, arrivalEpoch: Date.now() + 57 * HOUR, durationMin: 525, classCode: "SL", className: "Sleeper", quota: "GN" },
  passengers: [{ name: "Asha", age: 50, gender: "F", allocation: seat(2, 42) }, { name: "Ravi", age: 24, gender: "M", allocation: seat(5, 45) }],
  fare: { basePaise: 100, discountPaise: 0, convenienceFeePaise: 0, taxPaise: 0, totalPaise: 100, lines: [] }, contact: { email: "a@example.com", phone: "9000000000" }, payment: null, createdAt: null,
  movedFrom: { trainId: "st-92611", trainNumber: "92611", trainName: "Old Express", startDate: "2026-12-28", departureEpoch: 1, at: 1, reason: "TIMETABLE" },
};
vi.mock("@/services/bookings", async (real) => ({ ...(await real<object>()), watchBooking: (_: string, cb: (b: unknown) => void) => { cb(booking); return () => undefined; } }));
vi.mock("@/services/content", async (real) => ({ ...(await real<object>()), getPublicSettings: async () => null }));
vi.mock("@/components/trains/CoachStrip", () => ({ CoachStrip: ({ mine }: { mine: string[] }) => <p>mine: {mine.join(" ")}</p> }));

import { ConfirmationPage } from "@/pages/checkout/ConfirmationPage";

it("a ticket moved to another train shows only its new coach, everywhere on the page", async () => {
  const { container } = render(
    <MemoryRouter initialEntries={["/booking/confirmation/b1"]}>
      <Routes><Route path="/booking/confirmation/:bookingId" element={<ConfirmationPage />} /></Routes>
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.getAllByText("CNF / S1 / 2 / MB")).toHaveLength(2));
  expect(screen.getAllByText("CNF / S1 / 5 / MB")).toHaveLength(2);
  expect(screen.getByText("S1 / 2, S1 / 5")).toBeTruthy();
  expect(container.textContent).not.toContain("S5");
});
