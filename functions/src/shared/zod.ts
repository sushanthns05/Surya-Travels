/**
 * zod, set up once for the server and the website. Import `z` from here and never from "zod" itself, because the
 * setup must run before the first schema is made.
 *
 * - Rules without a text of their own answer in the short words customers already know ("Required"). The words zod 4
 *   brings show the inside of the rule instead, such as "Invalid string: must match pattern /^[A-Z]{3}$/".
 * - `jitless`: zod 4 otherwise tries to build code from text, which the website's Content-Security-Policy blocks.
 */
import { z } from "zod";

const quoted = (values: readonly unknown[], separator: string) => values.map((v) => (typeof v === "string" ? `'${v}'` : String(v))).join(separator);

function kindOf(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  return Number.isNaN(v) ? "nan" : typeof v;
}

const TYPE_NAMES: Record<string, string> = { int: "integer", record: "object", tuple: "array" };

/** The words for a problem, or undefined to leave them to zod. */
function words(issue: z.core.$ZodRawIssue): string | undefined {
  switch (issue.code) {
    case "invalid_type":
      if (issue.input === undefined) return "Required";
      if (issue.input === Infinity || issue.input === -Infinity) return "Number must be finite";
      return `Expected ${TYPE_NAMES[issue.expected] ?? issue.expected}, received ${issue.expected === "int" ? "float" : kindOf(issue.input)}`;
    case "invalid_value":
      if (issue.values.length === 1) return `Invalid literal value, expected ${JSON.stringify(issue.values[0])}`;
      if (issue.input === undefined) return "Required";
      if (typeof issue.input !== "string") return `Expected ${quoted(issue.values, " | ")}, received ${kindOf(issue.input)}`;
      return `Invalid enum value. Expected ${quoted(issue.values, " | ")}, received '${issue.input}'`;
    case "invalid_format":
      return issue.format === "regex" ? "Invalid" : `Invalid ${issue.format}`;
    case "invalid_key":
      return "Invalid";
    case "unrecognized_keys":
      return `Unrecognized key(s) in object: ${quoted(issue.keys, ", ")}`;
    case "too_small": {
      const n = String(issue.minimum);
      if (issue.origin === "array") return `Array must contain ${issue.exact ? "exactly" : issue.inclusive ? "at least" : "more than"} ${n} element(s)`;
      if (issue.origin === "string") return `String must contain ${issue.exact ? "exactly" : issue.inclusive ? "at least" : "over"} ${n} character(s)`;
      return `Number must be ${issue.inclusive ? "greater than or equal to" : "greater than"} ${n}`;
    }
    case "too_big": {
      const n = String(issue.maximum);
      if (issue.origin === "array") return `Array must contain ${issue.exact ? "exactly" : issue.inclusive ? "at most" : "less than"} ${n} element(s)`;
      if (issue.origin === "string") return `String must contain ${issue.exact ? "exactly" : issue.inclusive ? "at most" : "under"} ${n} character(s)`;
      return `Number must be ${issue.inclusive ? "less than or equal to" : "less than"} ${n}`;
    }
    default:
      return undefined;
  }
}

z.config({ jitless: true, customError: words });

export { z };
