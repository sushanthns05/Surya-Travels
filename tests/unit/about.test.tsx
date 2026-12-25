import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
vi.mock("@/services/content", async (real) => ({ ...(await real<object>()), getPublicSettings: async () => null }));
import AboutPage from "@/pages/info/AboutPage";

it("the About page names the founder and leaders, with the vision, mission and story", () => {
  render(<MemoryRouter><AboutPage /></MemoryRouter>);
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("About Surya Travels");
  expect(screen.getByRole("img", { name: "Photo of Sushanth N S" })).toBeInTheDocument();
  for (const t of ["Sushanth N S", "Vikas D K", "Yashas Gowda H R", "Yashwanth S B", "President, Surya Travels", "Company details", "Registered office", "Our vision", "Our mission", "19 December 2026"]) expect(screen.getByText(t)).toBeInTheDocument();
  expect(screen.getAllByRole("listitem").length).toBe(5 + 3 + 6);
});
