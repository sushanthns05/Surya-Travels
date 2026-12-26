import { HttpsError, type FunctionsErrorCode } from "firebase-functions/v2/https";
import { logger } from "firebase-functions";
import { z } from "../shared/zod";

/** Errors that are safe to show to customers. */
export class AppError extends Error {
  constructor(
    public code: FunctionsErrorCode,
    message: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const fail = (code: FunctionsErrorCode, message: string, details?: Record<string, unknown>): never => {
  throw new AppError(code, message, details);
};

export function toHttpsError(err: unknown, op: string): HttpsError {
  if (err instanceof HttpsError) return err;
  if (err instanceof AppError) return new HttpsError(err.code, err.message, err.details);
  if (err instanceof z.ZodError) {
    const fields: Record<string, string> = {};
    for (const i of err.issues) fields[i.path.join(".") || "_form"] ??= i.message;
    return new HttpsError("invalid-argument", "Some details are invalid. Please check and try again.", { fields });
  }
  // Firestore FAILED_PRECONDITION about a missing/building index: say so instead of a generic error.
  const fe = err as { code?: unknown; message?: unknown };
  if ((fe.code === 9 || fe.code === "failed-precondition") && typeof fe.message === "string" && /index/i.test(fe.message)) {
    logger.error("Missing Firestore index", { op, message: fe.message });
    return new HttpsError("failed-precondition", "This view needs a database index that is still being built. Please try again in a few minutes.");
  }
  // Never leak internals: log server-side (without payloads) and return a generic message.
  logger.error("Unhandled error", { op, message: err instanceof Error ? err.message : String(err) });
  return new HttpsError("internal", "Something went wrong on our side. Please try again.");
}
