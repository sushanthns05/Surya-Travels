import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pkg from "../../package.json";
// @ts-expect-error A plain script without types.
import { problems } from "../../scripts/check-release.mjs";

const native = vi.hoisted(() => ({ on: false }));
vi.mock("@/native/platform", async (real) => ({ ...(await real<object>()), isNativeApp: () => native.on }));
vi.mock("@capacitor/core", async (real) => {
  const m = await real<typeof import("@capacitor/core")>();
  return { ...m, Capacitor: { ...m.Capacitor, getPlatform: () => (native.on ? "android" : "web") } };
});

import { APP_VERSION, checkForUpdate, compareVersions, getUpdate, installUpdate, isBusyPage, later, leave, resetUpdates } from "@/app/update";
import { NeedsLatest, UpdateBanner } from "@/components/update/UpdateNotice";

const NOTES = { en: ["Something new"], hi: ["कुछ नया"], kn: ["ಹೊಸದು"] };
const info = (o: object) => ({ version: "50.0.0", build: "b", required: false, minVersion: null, notes: NOTES, apk: null, ...o });
const answer = (v: unknown) => vi.stubGlobal("fetch", vi.fn(async () => (v ? new Response(JSON.stringify(v)) : Promise.reject(new Error("offline")))));
const at = (path: string, ui = <UpdateBanner />) => render(<MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>);

beforeEach(() => { localStorage.clear(); native.on = false; resetUpdates(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("version numbers", () => {
  it("come from package.json", () => expect(APP_VERSION).toBe(pkg.version));
  it("compare by number, not by letter", () => {
    expect(compareVersions("1.10.0", "1.9.9")).toBeGreaterThan(0);
    expect(compareVersions("1.1.0", "1.1.0")).toBe(0);
    expect(compareVersions("1.1.9", "2.0.0")).toBeLessThan(0);
  });
});

describe("offering an update", () => {
  it("shows the version, notes and both choices", async () => {
    answer(info({}));
    at("/");
    await act(() => checkForUpdate());
    expect(screen.getByText("Version 50.0.0 is available")).toBeInTheDocument();
    expect(screen.getByText("Something new")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Install update" })).toBeInTheDocument();
    act(() => later());
    expect(screen.queryByText("Version 50.0.0 is available")).toBeNull();
  });

  it.each(["/checkout/train", "/payment/abc", "/flights/book/x", "/flights/pay/x", "/buses/b1/seats", "/driver/tracking"])("does not get in the way on %s", async (path) => {
    answer(info({ minVersion: "50.0.0", required: true }));
    at(path);
    await act(() => checkForUpdate());
    expect(getUpdate().phase).toBe("ready");
    expect(isBusyPage(path)).toBe(true);
    expect(screen.queryByText("Version 50.0.0 is available")).toBeNull();
  });

  it("says nothing about a missing answer, unless the customer asked", async () => {
    answer(null);
    await checkForUpdate();
    expect(getUpdate()).toMatchObject({ phase: "current", checkFailed: false });
    await checkForUpdate(true);
    expect(getUpdate().checkFailed).toBe(true);
  });

  it("ignores the home page in place of version.json", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<!doctype html>")));
    await checkForUpdate();
    expect(getUpdate().phase).toBe("current");
  });
});

describe("a required update", () => {
  it("still counts when a normal version follows it", async () => {
    answer(info({ version: "51.0.0", required: false, minVersion: "50.0.0" }));
    await checkForUpdate();
    expect(getUpdate().required).toBe(true);
  });
  it("is not asked of someone who has it already", async () => {
    answer(info({ minVersion: "1.0.0" }));
    await checkForUpdate();
    expect(getUpdate()).toMatchObject({ phase: "ready", required: false });
  });
  it("stops a new booking, but not one already on the screen", async () => {
    answer(info({ minVersion: "50.0.0" }));
    const open = at("/checkout/train", <NeedsLatest>the form</NeedsLatest>);
    await act(() => checkForUpdate());
    expect(screen.getByText("the form")).toBeInTheDocument();
    open.unmount();
    at("/checkout/train", <NeedsLatest>the form</NeedsLatest>);
    expect(screen.queryByText("the form")).toBeNull();
    expect(screen.getByText("Update needed to book")).toBeInTheDocument();
  });
  it("lets seats already held on a bus be booked", async () => {
    answer(info({ minVersion: "50.0.0" }));
    await checkForUpdate();
    at("/checkout/bus", <NeedsLatest>the form</NeedsLatest>);
    expect(screen.getByText("the form")).toBeInTheDocument();
  });
});

describe("the Android app", () => {
  beforeEach(() => { native.on = true; });
  it("is offered only versions that have an APK", async () => {
    answer(info({}));
    await checkForUpdate();
    expect(getUpdate().phase).toBe("current");
  });
  it("opens the APK, and never reloads itself", async () => {
    const open = vi.spyOn(leave, "open").mockImplementation(() => undefined);
    const reload = vi.spyOn(leave, "reload").mockImplementation(() => undefined);
    answer(info({ apk: { version: "49.0.0", url: "https://github.com/x/surya-travels-49.0.0.apk" } }));
    await checkForUpdate();
    expect(fetch).toHaveBeenCalledWith("https://suryatravels.web.app/version.json", expect.anything());
    expect(getUpdate()).toMatchObject({ phase: "ready", version: "49.0.0" });
    await installUpdate();
    expect(open).toHaveBeenCalledWith("https://github.com/x/surya-travels-49.0.0.apk");
    expect(reload).not.toHaveBeenCalled();
  });
  it("is not blocked by a required version that has no APK yet", async () => {
    answer(info({ minVersion: "50.0.0", apk: { version: "49.0.0", url: "x" } }));
    await checkForUpdate();
    expect(getUpdate().required).toBe(false);
  });
});

describe("before publishing", () => {
  const v = (o: object) => ({ version: "1.2.0", build: "a", minVersion: null, ...o });
  it("lets the first and any higher version through", () => {
    expect(problems(v({}), null)).toEqual([]);
    expect(problems(v({ version: "1.10.0" }), v({}))).toEqual([]);
    expect(problems(v({}), v({}))).toEqual([]);
  });
  it("stops other files under the same number, older numbers and a forgotten required version", () => {
    expect(problems(v({ build: "b" }), v({}))).toHaveLength(1);
    expect(problems(v({ version: "1.1.9" }), v({}))).toHaveLength(1);
    expect(problems(v({ version: "1.3.0" }), v({ minVersion: "1.2.0" }))).toHaveLength(1);
    expect(problems(v({ version: "1.3.0", minVersion: "1.2.0" }), v({ minVersion: "1.2.0" }))).toEqual([]);
  });
});
