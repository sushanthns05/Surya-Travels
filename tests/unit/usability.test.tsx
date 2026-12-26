import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ settings: () => new Promise<never>(() => undefined) as Promise<any>, search: 0 }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: null, role: null, initializing: false }) }));
vi.mock("@/services/content", async (real) => ({ ...(await real<object>()), getPublicSettings: () => h.settings(), getFaqs: async () => [] }));
vi.mock("@/services/api", async (real) => ({ ...(await real<object>()), publicApi: (op: string) => { if (op.startsWith("search")) h.search++; return new Promise(() => undefined); } }));
vi.mock("@/components/booking/SearchWidget", () => ({ SearchWidget: () => null }));
import { NewTimetableBanner } from "@/components/home/NewTimetableBanner";
import { BusSearchPage } from "@/pages/buses/BusSearchPage";
import { HelpPage } from "@/pages/info/InfoPages";
import { TrainSearchPage } from "@/pages/trains/TrainSearchPage";
import { SURYA_SUPPORT } from "@shared";

beforeEach(() => { localStorage.clear(); h.search = 0; vi.useFakeTimers({ now: new Date("2026-12-26T06:00:00Z") }); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const banner = () => render(<MemoryRouter><NewTimetableBanner /></MemoryRouter>);

it("the timetable strip opens its details, and stays away once dismissed", () => {
  const { unmount } = banner();
  expect(screen.getByText("New train numbers")).not.toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Details" }));
  expect(screen.getByText("New train numbers")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss announcement" }));
  expect(screen.queryByText(/New train timetable/)).toBeNull();
  unmount();
  banner();
  expect(screen.queryByText(/New train timetable/)).toBeNull();
});

it("the timetable strip still works where the browser refuses to remember", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("no storage"); });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("no storage"); });
  banner();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss announcement" }));
  expect(screen.queryByText(/New train timetable/)).toBeNull();
});

it.each([["loading", () => new Promise<never>(() => undefined)], ["failed", () => Promise.reject(new Error("down"))]])("support details are the standard ones when %s", async (_n, load) => {
  h.settings = load;
  render(<MemoryRouter><HelpPage /></MemoryRouter>);
  await act(async () => { await Promise.resolve(); });
  for (const t of [SURYA_SUPPORT.email, SURYA_SUPPORT.phone, SURYA_SUPPORT.hours]) expect(screen.getByText(t)).toBeInTheDocument();
});

it.each([["trains", <TrainSearchPage key="t" />, "/trains/search?from=SBC&to=MYS&date=2026-12-27"], ["buses", <BusSearchPage key="b" />, "/buses/search?from=bengaluru&to=mysuru&date=2026-12-27"]])("a search for %s that takes over 5 seconds says so and can be tried again", (_n, page, url) => {
  render(<MemoryRouter initialEntries={[url]}>{page}</MemoryRouter>);
  const text = "Waking up the server, please wait";
  act(() => { vi.advanceTimersByTime(4900); });
  expect(screen.queryByText(text)).toBeNull();
  act(() => { vi.advanceTimersByTime(200); });
  expect(screen.getByText(text)).toBeInTheDocument();
  expect(h.search).toBe(1);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(h.search).toBe(2);
  expect(screen.queryByText(text)).toBeNull();
  act(() => { vi.advanceTimersByTime(5100); });
  expect(screen.getByText(text)).toBeInTheDocument();
});
