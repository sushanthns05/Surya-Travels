import { httpsCallable, type HttpsCallable } from "firebase/functions";
import { auth, functions, USE_EMULATORS } from "@/firebase/config";
import { fetchRetry } from "@/services/fetchRetry";

type Fn = "publicApi" | "customerApi" | "paymentApi" | "adminApi";
const cache = new Map<Fn, HttpsCallable<unknown, unknown>>();
/** Loading the whole timetable saves thousands of trains one by one, so it gets longer than other calls, which allow for a server that
 * was stopped for lack of visitors: its host needs about a minute to start it. */
const timeLimit = (op: string) => (op === "seedDemoCatalog" ? 600_000 : 90_000);
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, "") || "";

function callableFor(name: Fn) {
  let c = cache.get(name);
  if (!c) {
    c = httpsCallable(functions, name, { timeout: 60_000 });
    cache.set(name, c);
  }
  return c;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public code: string,
    public fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

async function callHttp<T>(fn: Fn, op: string, data: unknown): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const user = auth.currentUser;
  if (user) {
    const token = await user.getIdToken();
    headers.Authorization = `Bearer ${token}`;
  }

  let res: Response;
  try {
    const url = `${API_BASE_URL}/api/${fn}`;
    const init = () => ({ method: "POST", headers, body: JSON.stringify({ op, data }), signal: AbortSignal.timeout(timeLimit(op)) });
    // Searches and look-ups are safe to repeat; bookings, payments and changes are sent once only.
    res = fn === "publicApi" && op !== "dataWrite" ? await fetchRetry(url, init) : await fetch(url, init());
  } catch {
    throw new ApiError(
      "We could not reach Surya Travels servers. Please check your connection and try again.",
      "unavailable",
    );
  }

  const json = (await res.json().catch(() => null)) as {
    data?: T;
    error?: { code?: string; message?: string; details?: { fields?: Record<string, string> } };
  } | null;

  if (!res.ok || json?.error) {
    const code = (json?.error?.code ?? "internal").replace(/^functions\//, "");
    let message = json?.error?.message || "Something went wrong. Please try again.";
    if (code === "unavailable" || (code === "internal" && /fetch|network|^internal\b/i.test(message)))
      message = "We could not reach Surya Travels servers. Please check your connection and try again.";
    throw new ApiError(message, code, json?.error?.details?.fields ?? {});
  }

  return json?.data as T;
}

/** Calls a backend operation and normalises errors into ApiError with a customer-safe message. */
export async function callApi<T>(fn: Fn, op: string, data: unknown = {}): Promise<T> {
  if (API_BASE_URL && !USE_EMULATORS) {
    return callHttp<T>(fn, op, data);
  }
  try {
    const res = await callableFor(fn)({ op, data });
    return res.data as T;
  } catch (e) {
    const err = e as { code?: string; message?: string; details?: { fields?: Record<string, string> } };
    const code = (err.code ?? "internal").replace(/^functions\//, "");
    let message = err.message || "Something went wrong. Please try again.";
    if (code === "unavailable" || (code === "internal" && /fetch|network|^internal\b/i.test(message)))
      message = "We could not reach Surya Travels servers. Please check your connection and try again.";
    throw new ApiError(message, code, err.details?.fields ?? {});
  }
}

export const publicApi = <T>(op: string, data?: unknown) => callApi<T>("publicApi", op, data);
export const customerApi = <T>(op: string, data?: unknown) => callApi<T>("customerApi", op, data);
export const paymentApi = <T>(op: string, data?: unknown) => callApi<T>("paymentApi", op, data);
export const adminApi = <T>(op: string, data?: unknown) => callApi<T>("adminApi", op, data);

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return "Something went wrong. Please try again.";
}
