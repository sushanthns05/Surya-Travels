import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import trainList from "../../functions/src/catalog/trainList.json";

const h = vi.hoisted(() => ({ user: null as { uid: string } | null, role: null as string | null, profile: {} as object, read: 0 }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: h.user, role: h.role, initializing: false }) }));
vi.mock("@/services/store", async (real) => ({ ...(await real<object>()), getDoc: async () => { h.read++; return { data: () => h.profile }; } }));
import { SAMPLE_TRAINS, TrackingHubPage } from "@/pages/tracking/TrackingHubPage";

const open = () => render(<MemoryRouter><TrackingHubPage /></MemoryRouter>);
beforeEach(() => { Object.assign(h, { user: null, role: null, profile: {}, read: 0 }); });

it("suggests trains that are in the running list, and names both search boxes", () => {
  for (const t of SAMPLE_TRAINS) expect((trainList as string[][]).find((r) => r[0] === t.number)?.[2]).toBe(t.name);
  open();
  expect(screen.getByRole("link", { name: "14127 Surya NS SuperFast Express" })).toHaveAttribute("href", expect.stringMatching(/^\/tracking\/trains\/14127\/\d{4}-\d\d-\d\d$/));
  expect(screen.getByLabelText("Train number, name or station")).toBeInTheDocument();
  expect(screen.getByLabelText("Bus number, city or booking reference")).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/Render|12007|12951|16515/);
});

it("shows the crew and staff links to nobody else", async () => {
  open();
  expect(screen.queryByText("Driver GPS Portal")).toBeNull();
  expect(screen.queryByText("Admin Fleet Dashboard")).toBeNull();
  h.user = { uid: "customer" };
  open();
  await waitFor(() => expect(h.read).toBe(1));
  expect(screen.queryByText("Driver GPS Portal")).toBeNull();
  expect(screen.queryByText("Admin Fleet Dashboard")).toBeNull();
});

it("shows a driver only the driver portal", async () => {
  Object.assign(h, { user: { uid: "d" }, profile: { role: "driver" } });
  open();
  expect(await screen.findByText("Driver GPS Portal")).toBeInTheDocument();
  expect(screen.queryByText("Admin Fleet Dashboard")).toBeNull();
});

it("shows an admin only the fleet dashboard", async () => {
  Object.assign(h, { user: { uid: "a" }, role: "ops_admin" });
  open();
  await waitFor(() => expect(h.read).toBe(1));
  expect(screen.getByText("Admin Fleet Dashboard")).toBeInTheDocument();
  expect(screen.queryByText("Driver GPS Portal")).toBeNull();
});
