import { createHash, randomBytes } from "node:crypto";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I

export function randomCode(len: number): string {
  const bytes = randomBytes(len);
  let out = "";
  for (let i = 0; i < len; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

/** Surya Travels booking reference, e.g. "STB-7K4M9Q2X" (bus) / "STT-…" (train). Not a railway PNR. */
export function bookingReference(mode: "train" | "bus"): string {
  return `ST${mode === "train" ? "T" : "B"}-${randomCode(8)}`;
}

/** Deterministic document id for idempotent creates. */
export function idempotentId(...parts: string[]): string {
  return createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 28);
}

/** Luhn check digit for a string of digits. */
function luhnDigit(digits: string): number {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return (10 - (sum % 10)) % 10;
}

/** Surya Travels PNR for a train ticket: 10 digits, never starting with 0, the last a check digit (Luhn). */
export function suryaPnr(): string {
  const bytes = randomBytes(9);
  let body = String(1 + (bytes[0]! % 9));
  for (let i = 1; i < 9; i++) body += String(bytes[i]! % 10);
  return body + luhnDigit(body);
}

/** Whether a 10-digit number is a well-formed Surya PNR (catches most typing mistakes). */
export function isValidPnr(pnr: string): boolean {
  return /^[1-9]\d{9}$/.test(pnr) && luhnDigit(pnr.slice(0, 9)) === Number(pnr[9]);
}
