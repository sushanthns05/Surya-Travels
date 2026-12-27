import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A browser that keeps versions, with the saved files faked: only the steps the customer takes are under test. */
const saved = vi.hoisted(() => ({ has: false }));
vi.mock("@/app/installed", () => ({
  canInstall: () => true,
  readInstalled: vi.fn(async () => null),
  isSaved: vi.fn(async () => saved.has),
  saveVersion: vi.fn(async (_v: unknown, onProgress?: (p: number) => void) => { onProgress?.(1); saved.has = true; }),
  install: vi.fn(async () => undefined),
}));

import * as installed from "@/app/installed";
import { checkForUpdate, downloadUpdate, getUpdate, installUpdate, leave, resetUpdates, startUpdates } from "@/app/update";
import { UpdateBanner } from "@/components/update/UpdateNotice";

const NOTES = { en: ["Something new"], hi: ["कुछ नया"], kn: ["ಹೊಸದು"] };
const INFO = { version: "50.0.0", build: "b", required: false, minVersion: null, notes: NOTES, apk: null };
const FILES = { version: "50.0.0", build: "b", files: [["/index.html", "x"]] };

beforeEach(() => {
  localStorage.clear();
  saved.has = false;
  resetUpdates();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(String(url).includes("files.json") ? FILES : INFO))));
  startUpdates(Promise.resolve(true))();
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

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

    await installUpdate();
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
});
