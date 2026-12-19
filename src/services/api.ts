import { httpsCallable, type HttpsCallable } from "firebase/functions";
import { functions } from "@/firebase/config";

type Fn = "publicApi" | "customerApi" | "paymentApi" | "adminApi";
const cache = new Map<Fn, HttpsCallable<unknown, unknown>>();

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

/** Calls a backend operation and normalises errors into ApiError with a customer-safe message. */
export async function callApi<T>(fn: Fn, op: string, data: unknown = {}): Promise<T> {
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
