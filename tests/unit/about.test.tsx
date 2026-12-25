import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ saved: null as object | null, fail: false, sent: [] as [string, any][] }));
vi.mock("@/services/content", async (real) => ({ ...(await real<object>()), getPublicSettings: async () => null }));
vi.mock("@/services/store", async (real) => ({
  ...(await real<object>()),
  getDoc: async () => { if (api.fail) throw new Error("No connection"); return { exists: () => !!api.saved, data: () => api.saved }; },
}));
vi.mock("@/services/api", async (real) => ({ ...(await real<object>()), adminApi: async (op: string, data: unknown) => { api.sent.push([op, data]); return { ok: true }; } }));
vi.mock("@/pages/admin/AdminApp", () => ({ useCanEdit: () => true }));

import { AdminAbout } from "@/pages/admin/AdminAbout";
import AboutPage from "@/pages/info/AboutPage";

const page = () => render(<MemoryRouter><AboutPage /></MemoryRouter>);
/** Finds a box in the editor by its id: looking up a label in a form this long is slow. */
const field = (id: string) => waitFor(() => { const e = document.getElementById(id); expect(e).toBeInTheDocument(); return e!; });
beforeEach(() => { api.saved = null; api.fail = false; api.sent = []; });

it("the About page names the founder and leaders, with the vision, mission and story", async () => {
  page();
  expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("About Surya Travels");
  expect(screen.getByRole("img", { name: "Photo of Sushanth N S" })).toBeInTheDocument();
  for (const t of ["Sushanth N S", "Vikas D K", "Yashas Gowda H R", "Yashwanth S B", "President, Surya Travels", "Company details", "Registered office", "Our vision", "Our mission", "19 December 2026"]) expect(screen.getByText(t)).toBeInTheDocument();
  expect(screen.getAllByRole("listitem").length).toBe(5 + 3 + 6);
});

it("shows what an administrator saved, and the standard text for what was left empty", async () => {
  api.saved = { vision: "Our newest vision", mission: "", leaders: [{ name: "Asha Rao", role: "Chairperson", photo: "" }], company: [{ label: "Founded", value: "2020" }] };
  page();
  expect(await screen.findByText("Our newest vision")).toBeInTheDocument();
  expect(screen.getByText(/^To run our own trains/)).toBeInTheDocument();
  expect(screen.getByText("Asha Rao")).toBeInTheDocument();
  expect(screen.getByText("2020")).toBeInTheDocument();
  expect(screen.queryByText("Sushanth N S")).toBeNull();
});

it("still shows the standard page when the saved text can't be read", async () => {
  api.fail = true;
  page();
  expect(await screen.findByText("Yashas Gowda H R")).toBeInTheDocument();
});

it("an administrator changes a position, adds a leader and saves", async () => {
  render(<AdminAbout />);
  fireEvent.change(await field("l-role-2"), { target: { value: "Chairperson" } });
  fireEvent.click(screen.getByText("Add a leader"));
  fireEvent.click(screen.getByText("Save About page"));
  expect(await screen.findByText("Every leader needs a name and a position.")).toBeInTheDocument();
  expect(api.sent).toEqual([]);
  fireEvent.change(await field("l-name-4"), { target: { value: "Asha Rao" } });
  fireEvent.change(await field("l-role-4"), { target: { value: "Director" } });
  fireEvent.click(screen.getByText("Save About page"));
  await waitFor(() => expect(api.sent).toHaveLength(1));
  const [op, data] = api.sent[0]!;
  expect(op).toBe("updateAbout");
  expect(data.leaders.map((l: any) => l.role)).toEqual(["Founder and CEO, Surya Group of Industries", "Vice Chairman, Surya Group", "Chairperson", "Vice President, Surya Travels", "Director"]);
});

it("does not save a registration number that can't be right", async () => {
  render(<AdminAbout />);
  fireEvent.click(await screen.findByText("Add a detail"));
  fireEvent.change(await field("c-label-4"), { target: { value: "GSTIN" } });
  fireEvent.change(await field("c-value-4"), { target: { value: "29DETOP4776D1Z5" } });
  fireEvent.click(screen.getByText("Save About page"));
  expect(await screen.findByText(/This GSTIN is not valid/)).toBeInTheDocument();
  expect(api.sent).toEqual([]);
});

it("does not open the editor when the saved text can't be read", async () => {
  api.fail = true;
  render(<AdminAbout />);
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(screen.queryByText("Save About page")).toBeNull();
});
