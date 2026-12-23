/**
 * Counts what each provider is asked and what it is expected to cost, and stops paid tracking calls at a daily limit.
 * Costs are estimates from the public price list; the provider's bill is what counts.
 */
import { FieldValue } from "firebase-admin/firestore";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import { todayIST } from "../shared";

interface Day { date: string; calls: number; errors: number; microUsd: number; ops: Record<string, number> }
const days = new Map<string, Promise<Day>>();
const blank = (date: string): Day => ({ date, calls: 0, errors: 0, microUsd: 0, ops: {} });
const id = (provider: string, date: string) => `${provider}_${date}`;

/** Today's totals, continued from the database after a restart. */
function today(provider: string): Promise<Day> {
  const date = todayIST();
  const k = id(provider, date);
  let d = days.get(k);
  if (!d) {
    d = db().collection("flightApiUsage").doc(k).get().then((s) => ({ ...blank(date), ...(s.data() as Partial<Day> | undefined) }));
    d.catch(() => days.delete(k));
    for (const old of days.keys()) if (old.startsWith(provider)) days.delete(old);
    days.set(k, d);
  }
  return d;
}
export const dailyBudgetUsd = () => {
  const n = Number(process.env.FLIGHTAWARE_DAILY_BUDGET_USD);
  return Number.isFinite(n) && n > 0 ? n : 5;
};

/** Books a call before it is made, so calls made together cannot pass the limit. */
export async function spend(provider: "flightaware" | "duffel", op: string, usd: number): Promise<void> {
  const d = await today(provider);
  const micro = Math.round(usd * 1e6);
  if (provider === "flightaware" && d.microUsd + micro > dailyBudgetUsd() * 1e6) fail("resource-exhausted", "Live flight data has reached today's limit. Please try again tomorrow.");
  d.calls++;
  d.microUsd += micro;
  d.ops[op] = (d.ops[op] ?? 0) + 1;
  void db().collection("flightApiUsage").doc(id(provider, d.date)).set({ provider, date: d.date, calls: d.calls, errors: d.errors, microUsd: d.microUsd, ops: d.ops, updatedAt: FieldValue.serverTimestamp() }, { merge: true }).catch(() => undefined);
}
export async function countError(provider: "flightaware" | "duffel"): Promise<void> {
  (await today(provider)).errors++;
}
export async function usageReport(): Promise<{ budgetUsd: number; days: (Day & { provider: string })[] }> {
  const snap = await db().collection("flightApiUsage").orderBy("date", "desc").limit(60).get();
  return { budgetUsd: dailyBudgetUsd(), days: snap.docs.map((s) => s.data() as Day & { provider: string }).map(({ provider, date, calls, errors, microUsd, ops }) => ({ provider, date, calls, errors, microUsd, ops })) };
}
export const forgetUsage = () => days.clear();
