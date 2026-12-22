import { describe, expect, it, vi } from "vitest";

// In-memory stand-in for the PostgREST table, capped at 1,000 rows per request like the real project.
const rows = new Map<string, { collection: string; id: string; data: Record<string, unknown> }>();
const key = (c: string, id: string) => `${c}\u0000${id}`;
function query() {
  const eqs: [string, unknown][] = [];
  let range: [number, number] | null = null;
  const run = () => {
    let out = [...rows.values()].filter((r) => eqs.every(([f, v]) => (r as Record<string, unknown>)[f] === v)).sort((a, b) => a.id.localeCompare(b.id));
    out = range ? out.slice(range[0], range[1] + 1) : out;
    return out.slice(0, 1000);
  };
  const q = {
    eq: (f: string, v: unknown) => (eqs.push([f, v]), q),
    order: () => q,
    range: (a: number, b: number) => ((range = [a, b]), q),
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    then: (res: (v: { data: unknown; error: null }) => unknown) => Promise.resolve({ data: run(), error: null }).then(res),
  };
  return q;
}
const fake = {
  from: () => ({
    select: () => query(),
    upsert: async (r: { collection: string; id: string; data: Record<string, unknown> }) => (rows.set(key(r.collection, r.id), r), { error: null }),
    insert: async (r: { collection: string; id: string; data: Record<string, unknown> }) => {
      if (rows.has(key(r.collection, r.id))) return { error: { code: "23505", message: "duplicate" } };
      rows.set(key(r.collection, r.id), r);
      return { error: null };
    },
    update: (patch: { data: Record<string, unknown> }) => {
      const eqs: Record<string, string> = {};
      const u = {
        eq: (f: string, v: string) => {
          eqs[f] = v;
          if (eqs.collection && eqs.id) rows.set(key(eqs.collection, eqs.id), { collection: eqs.collection, id: eqs.id, data: patch.data });
          return eqs.collection && eqs.id ? Promise.resolve({ error: null }) : u;
        },
      };
      return u;
    },
  }),
};
vi.mock("../lib/supabase", () => ({ supabase: () => fake, supabaseEnabled: () => true }));

const { createSupabaseFirestore } = await import("../lib/supabaseFirestore");
const db = createSupabaseFirestore();

describe("Supabase adapter", () => {
  it("reads whole collections past the 1,000-row page limit", async () => {
    for (let i = 0; i < 2500; i++) rows.set(key("trains", `t${String(i).padStart(4, "0")}`), { collection: "trains", id: `t${String(i).padStart(4, "0")}`, data: { n: i } });
    const snap = await db.collection("trains").get();
    expect(snap.size).toBe(2500);
    expect((await db.collection("trains").where("n", ">=", 2400).get()).size).toBe(100);
  });

  it("reads every row once, in order, whatever the size", async () => {
    for (const n of [999, 1000, 1001, 4000, 4500]) {
      const name = `pages-${n}`;
      for (let i = 0; i < n; i++) {
        const id = String(i).padStart(5, "0");
        rows.set(key(name, id), { collection: name, id, data: { i } });
      }
      const ids = (await db.collection(name).get()).docs.map((d: { id: string }) => d.id);
      expect(ids).toEqual(Array.from({ length: n }, (_, i) => String(i).padStart(5, "0")));
    }
  });

  it("create() fails when the document exists", async () => {
    await db.collection("chartRuns").doc("r1").create({ a: 1 });
    await expect(db.collection("chartRuns").doc("r1").create({ a: 2 })).rejects.toThrow(/already exists/);
    expect((await db.collection("chartRuns").doc("r1").get()).data()).toEqual({ a: 1 });
  });

  it("runs transactions one at a time, so concurrent bookings never take the same berth", async () => {
    const ref = db.collection("trainInventory").doc("inv");
    await ref.set({ booked: 0 });
    const book = () =>
      db.runTransaction(async (tx) => {
        const n = ((await tx.get(ref)).data()!.booked as number) ?? 0;
        await new Promise((r) => setTimeout(r, 5));
        tx.set(ref, { booked: n + 1 });
        // A transaction started inside another must not wait for itself.
        await db.runTransaction(async () => undefined);
        return n + 1;
      });
    const berths = await Promise.all(Array.from({ length: 10 }, book));
    expect(berths.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect((await ref.get()).data()!.booked).toBe(10);
  });
});
