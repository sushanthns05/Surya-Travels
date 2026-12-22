import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchRetry } from "@/services/fetchRetry";

const page = (status: number) => new Response("<!DOCTYPE html>", { status, headers: { "Content-Type": "text/html" } });
const json = (status: number) => new Response("{}", { status, headers: { "Content-Type": "application/json" } });
const init = () => ({ method: "POST" });

describe("fetchRetry", () => {
  afterEach(() => vi.unstubAllGlobals());
  const stub = (...answers: (Response | Error)[]) => {
    const f = vi.fn(async () => {
      const a = answers.length > 1 ? answers.shift()! : answers[0]!;
      if (!(a instanceof Response)) throw a;
      return a.clone();
    });
    vi.stubGlobal("fetch", f);
    return f;
  };

  it("keeps trying while the server restarts, then returns its answer", async () => {
    const f = stub(new TypeError("Failed to fetch"), page(502), json(200));
    expect((await fetchRetry("/x", init, [1, 1, 1])).status).toBe(200);
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("returns errors from the API itself at once", async () => {
    for (const status of [400, 429, 500, 503]) {
      const f = stub(json(status));
      expect((await fetchRetry("/x", init, [1, 1])).status).toBe(status);
      expect(f).toHaveBeenCalledTimes(1);
    }
  });

  it("gives up in the end, and does not repeat a request that timed out", async () => {
    const down = stub(new TypeError("Failed to fetch"));
    await expect(fetchRetry("/x", init, [1, 1])).rejects.toThrow("Failed to fetch");
    expect(down).toHaveBeenCalledTimes(3);
    const slow = stub(new DOMException("timed out", "TimeoutError") as unknown as Error);
    await expect(fetchRetry("/x", init, [1, 1])).rejects.toThrow("timed out");
    expect(slow).toHaveBeenCalledTimes(1);
  });
});
