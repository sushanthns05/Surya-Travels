/** Waits between tries: about 20 seconds in all, enough for the server to come back after an update. */
const WAITS_MS = [1_000, 3_000, 6_000, 10_000];

/**
 * fetch() for requests that only read: tries again when the server cannot be reached or its host answers with an
 * error page of its own (as it does for a moment while a new version starts). Answers from Surya's own API, errors
 * included, are returned at once. Never use it for anything that books, pays or saves.
 */
export async function fetchRetry(url: string, init: () => RequestInit, waits: number[] = WAITS_MS): Promise<Response> {
  for (let i = 0; ; i++) {
    const last = i >= waits.length || (typeof navigator !== "undefined" && navigator.onLine === false);
    try {
      const res = await fetch(url, init());
      const hostError = res.status >= 502 && res.status <= 504 && !(res.headers.get("content-type") ?? "").includes("json");
      if (!hostError || last) return res;
    } catch (e) {
      // A request that ran out of time has already kept the customer waiting: do not start over.
      if (last || (e as Error).name === "TimeoutError" || (e as Error).name === "AbortError") throw e;
    }
    await new Promise((r) => setTimeout(r, waits[i]));
  }
}
