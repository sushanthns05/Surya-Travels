import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { SeatMap, type SeatView } from "@/components/seats/SeatMap";
import { FareSummary } from "@/components/booking/FareSummary";
import { computeTotals } from "@shared";

const auth = vi.hoisted(() => ({ state: { user: null as unknown, role: null as string | null, initializing: false } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth.state }));
const { RequireAdmin, RequireAuth } = await import("@/routes/guards");

const seat = (id: string, p: Partial<SeatView> = {}): SeatView => ({ id, label: id, deck: "lower", row: Number(id.slice(1)), col: 0, kind: "sleeper", category: "sleeper", state: "AVAILABLE", ladies: false, pricePaise: 90000, ...p });

describe("SeatMap", () => {
  const seats = [seat("L1"), seat("L2", { state: "BOOKED" }), seat("L3", { ladies: true }), seat("L4", { state: "HELD" })];
  const decks = [{ deck: "lower" as const, rows: 4, cols: 3 }];

  it("labels every seat with its state, not colour alone", () => {
    render(<SeatMap decks={decks} seats={seats} selected={["L1"]} onToggle={() => undefined} />);
    expect(screen.getByRole("button", { name: /Seat L1.*selected/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Seat L2.*booked/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Seat L3.*reserved for women.*available/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Seat L4.*held/ })).toBeDisabled();
  });

  it("selects and deselects available seats only", async () => {
    const onToggle = vi.fn();
    render(<SeatMap decks={decks} seats={seats} selected={[]} onToggle={onToggle} />);
    await userEvent.click(screen.getByRole("button", { name: /Seat L1/ }));
    await userEvent.click(screen.getByRole("button", { name: /Seat L2/ }));
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenCalledWith("L1");
  });
});

describe("FareSummary (booking summary)", () => {
  it("shows server fare lines, discount and the total", () => {
    const fare = computeTotals(180000, { convenienceFeeFlatRupees: 20, convenienceFeePercent: 0, gstPercentOnFee: 18 }, 18000, "WELCOME10");
    expect(fare.totalPaise).toBe(180000 - 18000 + 2000 + 360);
    render(<FareSummary fare={fare} />);
    expect(screen.getByText("Total payable").nextSibling).toHaveTextContent("₹1,643.60");
    expect(screen.getByText(/− ₹180/)).toBeInTheDocument();
  });
  it("shows a calculating state before the server quote arrives", () => {
    render(<FareSummary fare={null} />);
    expect(screen.getByText(/Calculating/)).toBeInTheDocument();
  });
});

describe("route guards (authentication states)", () => {
  const renderAt = (path: string) =>
    render(
      <RouterProvider
        router={createMemoryRouter(
          [
            { element: <RequireAuth />, children: [{ path: "/account", element: <p>account page</p> }] },
            { element: <RequireAdmin />, children: [{ path: "/admin", element: <p>admin page</p> }] },
            { path: "/login", element: <p>login page</p> },
            { path: "/admin/access", element: <p>access page</p> },
          ],
          { initialEntries: [path] },
        )}
      />,
    );
  beforeEach(() => { auth.state = { user: null, role: null, initializing: false }; });

  it("waits while Firebase restores the session instead of redirecting", () => {
    auth.state = { user: null, role: null, initializing: true };
    renderAt("/account");
    expect(screen.getByText(/Checking your session/)).toBeInTheDocument();
    expect(screen.queryByText("login page")).not.toBeInTheDocument();
  });
  it("sends signed-out users to login", () => {
    renderAt("/account");
    expect(screen.getByText("login page")).toBeInTheDocument();
  });
  it("lets signed-in customers into their account but not the admin area", () => {
    auth.state = { user: { uid: "u1" }, role: null, initializing: false };
    renderAt("/account");
    expect(screen.getByText("account page")).toBeInTheDocument();
  });
  it("redirects non-admins away from /admin", () => {
    auth.state = { user: { uid: "u1" }, role: null, initializing: false };
    renderAt("/admin");
    expect(screen.getByText("access page")).toBeInTheDocument();
  });
  it("admits users with an admin role claim", () => {
    auth.state = { user: { uid: "a1" }, role: "support", initializing: false };
    renderAt("/admin");
    expect(screen.getByText("admin page")).toBeInTheDocument();
  });
});
