/** PIN rules for PIN and fingerprint sign-in, the same in the app and on the server. */
export const PIN_PATTERN = /^\d{4,6}$/;

/** PINs and passwords have to be changed after this many days, and the last few cannot be used again. */
export const SECRET_MAX_AGE_DAYS = 50;
export const SECRET_MAX_AGE_MS = SECRET_MAX_AGE_DAYS * 86_400_000;
export const SECRET_HISTORY = 3;

/** True for PINs such as 1111, 1234 or 9876 that anyone would try first. */
export function easyPin(pin: string): boolean {
  const d = [...pin].map(Number);
  const steps = new Set(d.slice(1).map((n, i) => n - d[i]!));
  return steps.size === 1 && [...steps].every((s) => s === 0 || s === 1 || s === -1);
}
