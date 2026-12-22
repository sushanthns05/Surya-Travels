import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";
import { say, setLang, sayDays, tr } from "@/i18n";
import hi from "@/i18n/hi";
import kn from "@/i18n/kn";
import { PHRASES } from "@/i18n/phrases";

/** Every sentence given to tr() or mark() anywhere in the web app. */
function sentences(): Map<string, string> {
  const found = new Map<string, string>();
  const read = (dir: string) => {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, f.name);
      if (f.isDirectory()) {
        if (f.name !== "i18n") read(path);
      } else if (/\.tsx?$/.test(f.name)) {
        const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
        const visit = (n: ts.Node) => {
          if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ["tr", "mark"].includes(n.expression.text)) {
            const first = n.arguments[0];
            if (first && ts.isStringLiteralLike(first)) found.set(first.text, f.name);
          }
          n.forEachChild(visit);
        };
        visit(source);
      }
    }
  };
  read("src");
  return found;
}

const parts = (s: string) => new Set(s.match(/\{\d+\}/g) ?? []);

afterEach(() => setLang("en"));

describe("Hindi and Kannada", () => {
  const all = [...new Set([...sentences().keys(), ...PHRASES])];

  it.each([["Hindi", hi], ["Kannada", kn]] as const)("%s has every sentence, with the same changing parts", (_name, words) => {
    expect(all.length).toBeGreaterThan(900);
    expect(all.filter((s) => !words[s])).toEqual([]);
    // A part right after a letter only makes an English plural ("passenger{1}"), so a translation may leave it out.
    const wrong = all.filter((s) => {
      const plural = new Set([...s.matchAll(/[a-z](\{\d+\})/g)].map((m) => m[1]));
      const [en, other] = [parts(s), parts(words[s]!)];
      return [...other].some((p) => !en.has(p)) || [...en].some((p) => !other.has(p) && !plural.has(p));
    });
    expect(wrong).toEqual([]);
    expect(Object.keys(words).filter((s) => !all.includes(s))).toEqual([]);
  });

  it("fills in the parts in the order of the language", async () => {
    expect(tr("{0} of {1} trains", 3, 12)).toBe("3 of 12 trains");
    await setLang("kn");
    expect(tr("{0} of {1} trains", 3, 12)).toBe("12 ರಲ್ಲಿ 3 ರೈಲುಗಳು");
    expect(document.documentElement.lang).toBe("kn-IN");
    await setLang("hi");
    expect(tr("Not a sentence of the app")).toBe("Not a sentence of the app");
  });

  it("translates text that arrives from the server, and leaves unknown text alone", async () => {
    expect(say("Seat 4A is reserved for women passengers.")).toBe("Seat 4A is reserved for women passengers.");
    await setLang("hi");
    expect(say("Seat 4A is reserved for women passengers.")).toBe("सीट 4A महिला यात्रियों के लिए आरक्षित है।");
    expect(say("Disability concession 50% (2 passengers)")).toBe("दिव्यांग रियायत 50% (2 यात्री)");
    expect(say("Base fare incl. Smart Fare +10% and Tatkal ₹200 (2 × ₹850)")).toBe("मूल किराया, स्मार्ट फ़ेयर +10% और तत्काल ₹200 सहित (2 × ₹850)");
    expect(say("Train not found. [404]")).toBe("ट्रेन नहीं मिली।");
    expect(say("Something new from the server")).toBe("Something new from the server");
    expect(sayDays("Mon, Wed")).toBe("सोम, बुध");
  });
});
