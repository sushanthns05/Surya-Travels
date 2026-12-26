import { z } from "../shared/zod";
import type { AdminRole } from "../shared";
import type { CallContext } from "./context";
import { fail } from "./errors";
import { enforceRateLimit } from "./rateLimit";
import { ensureCustomStations } from "../stations/service";

export type Access = "public" | "user" | "verified-user" | AdminRole[];

export interface OpDef<S extends z.ZodType = z.ZodType> {
  schema: S;
  access: Access;
  /** Requests per window per caller (uid, or IP for anonymous callers). */
  rate?: { limit: number; windowSec: number };
  handler: (ctx: CallContext, input: z.infer<S>) => Promise<unknown>;
}

export const op = <S extends z.ZodType>(def: OpDef<S>): OpDef => def as unknown as OpDef;

export type OpMap = Record<string, OpDef>;

const envelope = z.object({ op: z.string().min(1).max(64), data: z.unknown().optional() });

/** Verifies authentication, authorization, rate limits and input before running an operation. */
export async function dispatch(ops: OpMap, ctx: CallContext, payload: unknown): Promise<unknown> {
  const { op: name, data } = envelope.parse(payload);
  const def = Object.prototype.hasOwnProperty.call(ops, name) ? ops[name] : undefined;
  if (!def) fail("not-found", "Unknown operation.");
  const d = def as OpDef;

  if (d.access !== "public") {
    if (!ctx.uid) fail("unauthenticated", "Please sign in to continue.");
    if (ctx.blocked && !Array.isArray(d.access)) fail("permission-denied", "Your Surya Travels account has been restricted. Please contact support.");
    if (d.access === "verified-user" && !ctx.emailVerified)
      fail("failed-precondition", "Please verify your email address before continuing.");
    if (Array.isArray(d.access) && (!ctx.role || !d.access.includes(ctx.role)))
      fail("permission-denied", "You do not have permission to perform this action.");
  }

  if (d.rate) {
    const who = ctx.uid ?? `ip:${ctx.ip ?? "unknown"}`;
    await enforceRateLimit(`${name}:${who}`, d.rate.limit, d.rate.windowSec, ctx.now);
  }

  // Admin-added stations must be registered before schemas check station codes.
  await ensureCustomStations();
  const input = d.schema.parse(data ?? {});
  return d.handler(ctx, input);
}
