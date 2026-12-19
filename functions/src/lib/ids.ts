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
