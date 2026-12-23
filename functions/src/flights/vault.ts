/**
 * Passport and birth details are sealed with AES-256-GCM before they are stored. The key is only in the server's
 * environment (FLIGHT_DATA_KEY, 32 bytes in base64), so a copy of the database alone cannot be read. `about` ties each
 * sealed value to its owner and record: moved to another record it no longer opens.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { fail } from "../lib/errors";

function key(): Buffer | null {
  const raw = (process.env.FLIGHT_DATA_KEY ?? "").trim();
  const k = raw ? Buffer.from(raw, "base64") : null;
  return k?.length === 32 ? k : null;
}
export const vaultReady = () => key() !== null;

export function seal(value: unknown, about: string): string {
  const k = key() ?? fail("failed-precondition", "Secure passenger storage is not configured yet, so these details cannot be saved.");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  c.setAAD(Buffer.from(about));
  const body = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return `v1.${Buffer.concat([iv, c.getAuthTag(), body]).toString("base64")}`;
}
export function unseal<T>(sealed: string, about: string): T {
  const k = key() ?? fail("failed-precondition", "Secure passenger storage is not configured, so these details cannot be read.");
  try {
    const b = Buffer.from(sealed.replace(/^v1\./, ""), "base64");
    const d = createDecipheriv("aes-256-gcm", k, b.subarray(0, 12));
    d.setAAD(Buffer.from(about));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8")) as T;
  } catch {
    return fail("failed-precondition", "The stored passenger details could not be opened. Please enter them again.");
  }
}
export const maskDocument = (n: string) => `••••${n.slice(-3)}`;
