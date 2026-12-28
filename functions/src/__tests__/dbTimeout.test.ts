/** A database request that never gets an answer must end by itself, or it would hold up every booking behind it. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { fetchInTime } from "../lib/supabase";

let server: Server;
let url: string;
beforeAll(async () => {
  server = createServer((req, res) => { if (req.url === "/ok") res.end("fine"); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.closeAllConnections(); server.close(); });

it("gives up on a request that stalls, and leaves the others alone", async () => {
  const f = fetchInTime(200);
  expect(await (await f(`${url}/ok`)).text()).toBe("fine");
  await expect(f(`${url}/stalls`)).rejects.toMatchObject({ name: "TimeoutError" });
});

it("still stops when the caller stops it", async () => {
  const stop = new AbortController();
  const wait = fetchInTime(5_000)(`${url}/stalls`, { signal: stop.signal });
  stop.abort();
  await expect(wait).rejects.toMatchObject({ name: "AbortError" });
});
