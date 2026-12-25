/** Checks the registration numbers a company shows about itself, so a mistyped one is never published. */
const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
/** The fourth letter of a PAN tells who holds it: a company, person, firm and so on. */
const PAN = /^[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z]$/;

/** The last character of a GSTIN, worked out from the other 14. */
export function gstinCheckDigit(first14: string): string {
  let sum = 0;
  [...first14].forEach((c, i) => {
    const p = DIGITS.indexOf(c) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  });
  return DIGITS[(36 - (sum % 36)) % 36]!;
}

type Kind = "GSTIN" | "PAN" | "CIN" | "LLPIN" | "Udyam";
function kindOf(label: string, value: string): Kind | null {
  if (/\bgst/i.test(label) || /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(value)) return "GSTIN";
  if (/\bllpin\b/i.test(label)) return "LLPIN";
  if (/\bcin\b|corporate identi/i.test(label) || /^[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/.test(value)) return "CIN";
  if (/\bpan\b/i.test(label) || /^[A-Z]{5}\d{4}[A-Z]$/.test(value)) return "PAN";
  if (/udyam/i.test(label) || value.startsWith("UDYAM")) return "Udyam";
  return null;
}

/** Why these details can't be right, or null. It can't tell whether a well-formed number is really the company's. */
export function registrationProblem(rows: { label: string; value: string }[]): string | null {
  const kinds = new Set<Kind>();
  for (const { label, value } of rows) {
    const v = value.toUpperCase().replace(/\s/g, "");
    const kind = kindOf(label, v);
    if (!kind) continue;
    kinds.add(kind);
    const check = "Copy it from the certificate.";
    if (kind === "GSTIN" && !(/^\d{2}[A-Z\d]{10}[A-Z\d]Z[A-Z\d]$/.test(v) && PAN.test(v.slice(2, 12)) && gstinCheckDigit(v.slice(0, 14)) === v[14])) return `This GSTIN is not valid. ${check}`;
    if (kind === "PAN" && !PAN.test(v)) return `This PAN is not valid. ${check}`;
    if (kind === "CIN" && !/^[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/.test(v)) return `This CIN is not valid. ${check}`;
    if (kind === "LLPIN" && !/^[A-Z]{3}-\d{4}$/.test(v)) return `This LLPIN is not valid. ${check}`;
    if (kind === "Udyam" && !/^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/.test(v)) return `This Udyam number is not valid. ${check}`;
  }
  return kinds.has("CIN") && kinds.has("LLPIN") ? "A business has a CIN (company) or an LLPIN (partnership), never both." : null;
}
