import { readFileSync, statSync } from "node:fs";
import { render, screen } from "@testing-library/react";
import { matchRoutes, MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import { router } from "@/app/router";
import { NotFoundPage } from "@/pages/info/InfoPages";

const SITE = "https://suryatravels.web.app";
const paths = [...readFileSync("public/sitemap.xml", "utf8").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!.replace(SITE, "") || "/");
const blocked = [...readFileSync("public/robots.txt", "utf8").matchAll(/^Disallow: (\S+)/gm)].map((m) => m[1]!);

it("lists only pages that exist and are open to everyone", () => {
  expect(paths.length).toBeGreaterThan(15);
  expect(new Set(paths).size).toBe(paths.length);
  for (const p of paths) {
    const route = matchRoutes(router.routes as never, p)!;
    expect(route.at(-1)!.route.path, p).not.toBe("*");
    expect(route.some((m) => m.route.path === undefined && m !== route[0] && !m.route.index), `${p} is behind the sign-in`).toBe(false);
    expect(blocked.some((b) => p.startsWith(b)), `${p} is blocked in robots.txt`).toBe(false);
  }
});

it("points link previews at a real picture of the size they expect", () => {
  const html = readFileSync("index.html", "utf8");
  for (const k of ["og:title", "og:description", "og:url", "og:image", "og:type"]) expect(html).toContain(`property="${k}"`);
  expect(html).toContain(`content="${SITE}/og-image.png"`);
  const png = readFileSync("public/og-image.png");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  expect(statSync("public/og-image.png").size).toBeLessThan(300_000);
});

it("the Not Found page has a main heading", () => {
  render(<MemoryRouter><NotFoundPage /></MemoryRouter>);
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("We couldn't find that page");
});
