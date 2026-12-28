/** Whether the server was only asleep (open at once) or is a new version (load trains and buses first). */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(async (_d: unknown) => undefined) }));
vi.mock("../lib/firebase", () => ({ db: () => ({ collection: () => ({ doc: () => ({ get: h.get, set: h.set }) }) }) }));
import { noteOpened, wokeUp } from "../lib/startup";

const saved = (d: unknown) => h.get.mockResolvedValue({ data: () => d });
beforeEach(() => { vi.stubEnv("RENDER_GIT_COMMIT", "abc"); h.get.mockReset(); h.set.mockClear(); });
afterEach(() => { vi.unstubAllEnvs(); });

it("knows a wake-up from a new version", async () => {
  saved({ commit: "abc" });
  expect(await wokeUp()).toBe(true);
  saved({ commit: "older" });
  expect(await wokeUp()).toBe(false);
  saved(undefined);
  expect(await wokeUp()).toBe(false);
});

it("counts as a new version when the database fails or is slow, or the host is another one", async () => {
  h.get.mockRejectedValue(new Error("down"));
  expect(await wokeUp()).toBe(false);
  h.get.mockReturnValue(new Promise(() => undefined));
  expect(await wokeUp(20)).toBe(false);
  vi.stubEnv("RENDER_GIT_COMMIT", "");
  h.get.mockClear();
  expect(await wokeUp()).toBe(false);
  expect(h.get).not.toHaveBeenCalled();
  await noteOpened();
  expect(h.set).not.toHaveBeenCalled();
});

it("notes the version it opened", async () => {
  await noteOpened();
  expect(h.set).toHaveBeenCalledWith({ commit: "abc" });
});
