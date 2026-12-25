/** Travel insurance: never chosen for the customer, hidden while no company is offered, and set up in Admin. */
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { InsuranceChoice } from "@shared";

const h = vi.hoisted(() => ({ companies: [] as any[], rows: [] as any[], calls: [] as [string, any][] }));
vi.mock("@/pages/admin/AdminApp", () => ({ useCanEdit: () => true }));
vi.mock("@/services/api", async (load) => ({
  ...(await load<object>()),
  publicApi: async () => ({ companies: h.companies }),
  adminApi: async (op: string, data: any) => { h.calls.push([op, data]); return op === "listInsuredPassengers" ? { rows: h.rows } : { companies: h.companies, id: "a" }; },
}));
const { InsurancePicker } = await import("@/components/booking/InsurancePicker");
const { AdminInsurance } = await import("@/pages/admin/AdminInsurance");
const company = { id: "a", name: "Test Insurance", premiumPaise: 45, modes: ["train"], policyNo: "P-1", deathRupees: 1_000_000, disabilityRupees: 0, hospitalRupees: 200_000, claimPhone: "1800 123 456", claimEmail: "", termsUrl: "https://example.com/terms", active: true };
const change = vi.fn();
function Picker({ start = null, trips = 1 }: { start?: InsuranceChoice | null; trips?: number }) {
  const [v, setV] = useState(start);
  return <InsurancePicker mode="train" trips={trips} value={v} onChange={(x) => { change(x); setV(x); }} />;
}
beforeEach(() => { h.companies = [company]; h.rows = []; h.calls = []; change.mockClear(); });

it("starts with no insurance, and shows the price and cover before anything is chosen", async () => {
  render(<Picker />);
  const pick = await screen.findByRole("radio", { name: /Test Insurance/ });
  expect(pick).not.toBeChecked();
  expect(screen.getByRole("radio", { name: "No insurance" })).toBeChecked();
  expect(screen.getByText("₹0.45 per passenger")).toBeInTheDocument();
  expect(screen.getByText("Death: ₹10,00,000")).toBeInTheDocument();
  expect(screen.queryByText(/^Disability/)).toBeNull();
  expect(screen.getByRole("link", { name: /Policy terms/ })).toHaveAttribute("href", "https://example.com/terms");
  const user = userEvent.setup();
  await user.click(pick);
  expect(change).toHaveBeenLastCalledWith({ companyId: "a", premiumPaise: 45 });
  expect(screen.getByText(/The premium is not refunded if you cancel/)).toBeInTheDocument();
  await user.click(screen.getByRole("radio", { name: "No insurance" }));
  expect(change).toHaveBeenLastCalledWith(null);
});
it("shows nothing while no company is offered", async () => {
  h.companies = [];
  const { container } = render(<Picker />);
  await waitFor(() => expect(container).toBeEmptyDOMElement());
});
it("drops an earlier choice when its price has changed", async () => {
  render(<Picker start={{ companyId: "a", premiumPaise: 30 }} trips={2} />);
  await waitFor(() => expect(change).toHaveBeenCalledWith(null));
  expect(screen.getByRole("radio", { name: "No insurance" })).toBeChecked();
  expect(screen.getByText("₹0.45 per passenger, each way")).toBeInTheDocument();
});
it("lets staff add a company, with the price in rupees saved as paise", async () => {
  h.companies = [];
  const user = userEvent.setup();
  render(<AdminInsurance />);
  expect(await screen.findByText(/Customers don't see insurance yet/)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Add company" }));
  await user.type(screen.getByLabelText("Company name"), "New Insurance");
  await user.type(screen.getByLabelText(/Premium per passenger/), "0.29");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(h.calls.find(([op]) => op === "upsertInsuranceCompany")?.[1]).toMatchObject({ name: "New Insurance", premiumPaise: 29, modes: ["train", "bus", "flight"], active: false }));
});
it("downloads the insured passengers with no name able to act as a spreadsheet formula", async () => {
  h.rows = [{ companyId: "a", company: "Test Insurance", policyNo: "P-1", mode: "train", bookingId: "b", reference: "ST1", name: '=HYPERLINK("x")', age: "30", gender: "M", service: "99881 Test", from: "A", to: "B", departEpoch: 1_798_000_000_000, arriveEpoch: 1_798_010_000_000, phone: "+919876543210", email: "a@example.com", premiumPaise: 45 }];
  let saved: Blob | null = null;
  URL.createObjectURL = vi.fn((b: Blob) => ((saved = b), "blob:x")) as never;
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  const user = userEvent.setup();
  render(<AdminInsurance />);
  await user.click(await screen.findByRole("tab", { name: "Insured passengers" }));
  expect(await screen.findByText("Test Insurance ₹0.45 (1)", { exact: false })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Download list" }));
  const csv = await new Promise<string>((r) => { const f = new FileReader(); f.onload = () => r(String(f.result)); f.readAsText(saved!); });
  expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  expect(csv).toContain('"+919876543210"');
  expect(csv).toContain('"0.45"');
});
