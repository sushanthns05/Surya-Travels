import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A browser that keeps versions, with the saved files faked: only the steps the customer takes are under test. */
const saved = vi.hoisted(() => ({ has: false, hold: null as null | Promise<void> }));
vi.mock("@/app/installed", () => ({
  canInstall: () => true,
  readInstalled: vi.fn(async () => null),
  isSaved: vi.fn(async () => saved.has),
  verifySaved: vi.fn(async (_v: unknown, onFile?: (d: number, t: number) => void) => { onFile?.(1, 1); return true; }),
  saveVersion: vi.fn(async (_v: unknown, onProgress?: (done: number, total: number) => void) => {
    onProgress?.(0, 5 * 1024 * 1024);
    onProgress?.(2 * 1024 * 1024, 5 * 1024 * 1024);
    await saved.hold;
    onProgress?.(5 * 1024 * 1024, 5 * 1024 * 1024);
    saved.has = true;
  }),
  install: vi.fn(async () => undefined),
}));

import * as installed from "@/app/installed";
import { checkForUpdate, downloadUpdate, getUpdate, installTime, installUpdate, isMajorUpdate, leave, resetUpdates, startUpdates, timing } from "@/app/update";
import { downloadLine, UpdateBanner } from "@/components/update/UpdateNotice";

const NOTES = { en: ["Something new"], hi: ["कुछ नया"], kn: ["ಹೊಸದು"] };
const INFO = { version: "50.0.0", build: "b", required: false, minVersion: null, notes: NOTES, apk: null };
const FILES = { version: "50.0.0", build: "b", files: [["/index.html", "x"]] };
const MB = 1024 * 1024;

beforeEach(() => {
  localStorage.clear();
  saved.has = false;
  saved.hold = null;
  timing.installMs = 0;
  timing.majorInstallMs = 0;
  resetUpdates();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(String(url).includes("files.json") ? FILES : INFO))));
  startUpdates(Promise.resolve(true))();
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); timing.installMs = 120_000; timing.majorInstallMs = 180_000; });

describe("a website update", () => {
  it("waits for the customer to download it, then to install it", async () => {
    const reload = vi.spyOn(leave, "reload").mockImplementation(() => undefined);
    render(<MemoryRouter><UpdateBanner /></MemoryRouter>);
    await act(() => checkForUpdate());
    expect(getUpdate().phase).toBe("waiting");
    expect(installed.saveVersion).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Download update" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Install update" })).toBeNull();

    await act(() => downloadUpdate());
    expect(installed.saveVersion).toHaveBeenCalledOnce();
    expect(getUpdate().phase).toBe("ready");
    expect(screen.getByRole("button", { name: "Install update" })).toBeInTheDocument();
    expect(installed.install).not.toHaveBeenCalled();

    await act(() => installUpdate());
    expect(installed.verifySaved).toHaveBeenCalledOnce();
    expect(installed.install).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("shows the download in MB while it runs", async () => {
    let release = () => {};
    saved.hold = new Promise((r) => (release = r));
    render(<MemoryRouter><UpdateBanner /></MemoryRouter>);
    await act(() => checkForUpdate());
    let running!: Promise<void>;
    act(() => { running = downloadUpdate(); });
    expect(await screen.findByText(/^2\.0 MB of 5\.0 MB/)).toBeInTheDocument();
    const ring = screen.getByRole("progressbar", { name: "Download progress" });
    expect(ring).toHaveAttribute("aria-valuenow", "40");
    expect(ring.querySelector("svg circle[stroke-dashoffset='60']")).not.toBeNull();
    release();
    await act(() => running);
    expect(getUpdate()).toMatchObject({ phase: "ready", bytes: 5 * MB, bytesTotal: 5 * MB });
  });

  it("gives speed and time left once they are known", () => {
    expect(downloadLine({ bytes: 3.2 * MB, bytesTotal: 8.4 * MB, speed: 1.3 * MB })).toBe("3.2 MB of 8.4 MB · 1.3 MB/s · About 4 s left");
    expect(downloadLine({ bytes: 1 * MB, bytesTotal: 40 * MB, speed: 300 * 1024 })).toBe("1.0 MB of 40.0 MB · 300 KB/s · About 3 min left");
    expect(downloadLine({ bytes: 0, bytesTotal: 2 * MB, speed: 0 })).toBe("0.0 MB of 2.0 MB");
  });

  it("covers the page while installing, then restarts it", async () => {
    timing.installMs = 400;
    timing.majorInstallMs = 400;
    const reload = vi.spyOn(leave, "reload").mockImplementation(() => undefined);
    saved.has = true;
    render(<MemoryRouter><UpdateBanner /></MemoryRouter>);
    await act(() => checkForUpdate());
    let running!: Promise<void>;
    act(() => { running = installUpdate(); });
    expect(await screen.findByRole("alertdialog", { name: "Installing version 50.0.0" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Checking the downloaded files");
    expect(reload).not.toHaveBeenCalled();
    await act(() => running);
    expect(getUpdate()).toMatchObject({ phase: "installing", step: 2, progress: 1 });
    expect(installed.install).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("can be installed straight away when it was downloaded on an earlier visit", async () => {
    saved.has = true;
    await checkForUpdate();
    expect(getUpdate().phase).toBe("ready");
    expect(installed.saveVersion).not.toHaveBeenCalled();
  });

  it("does not start downloading again on the next check", async () => {
    await checkForUpdate();
    await checkForUpdate();
    expect(getUpdate().phase).toBe("waiting");
    expect(installed.saveVersion).not.toHaveBeenCalled();
  });

  it("gives a major update 3 minutes to install and others 2", () => {
    timing.installMs = 120_000;
    timing.majorInstallMs = 180_000;
    expect(isMajorUpdate("1.1.6", "2.0.0")).toBe(true);
    expect(isMajorUpdate("1.1.6", "1.2.0")).toBe(false);
    expect(isMajorUpdate("1.1.6", "1.1.7")).toBe(false);
    expect(installTime("1.1.6", "2.0.0")).toBe(180_000);
    expect(installTime("1.1.6", "1.2.0")).toBe(120_000);
  });
});
