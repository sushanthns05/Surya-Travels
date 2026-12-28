import { describe, expect, it, vi } from "vitest";

// In-memory stand-in for the PostgREST table, capped at 1,000 rows per request like the real project.
const rows = new Map<string, { collection: string; id: string; data: Record<string, unknown> }>();
const key = (c: string, id: string) => `${c}\u0000${id}`;
let requests = 0;
let failOnId: string | null = null;
function query() {
  const eqs: [string, unknown][] = [];
  let ids: string[] | null = null;
  let range: [number, number] | null = null;
  const run = () => {
    let out = [...rows.values()].filter((r) => eqs.every(([f, v]) => (r as Record<string, unknown>)[f] === v)).sort((a, b) => a.id.localeCompare(b.id));
    if (ids) out = out.filter((r) => ids!.includes(r.id)).reverse(); // the database promises no order here
    out = range ? out.slice(range[0], range[1] + 1) : out;
    return out.slice(0, 1000);
  };
  const q = {
    eq: (f: string, v: unknown) => (eqs.push([f, v]), q),
    in: (_f: string, v: string[]) => ((ids = v), q),
    order: () => q,
    range: (a: number, b: number) => ((range = [a, b]), q),
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    then: (res: (v: { data: unknown; error: { message: string } | null }) => unknown) => {
      requests++;
      const failed = failOnId !== null && ids?.includes(failOnId);
      return Promise.resolve(failed ? { data: null, error: { message: "database busy" } } : { data: run(), error: null }).then(res);
    },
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

  it("gives the next page, not the first one again", async () => {
    for (let i = 0; i < 2100; i++) rows.set(key("paged", String(i).padStart(4, "0")), { collection: "paged", id: String(i).padStart(4, "0"), data: { n: i, group: 1 } });
    const seen: number[] = [];
    for (let at = 0; ; at += 500) {
      const page = await db.collection("paged").where("group", "==", 1).orderBy("group", "asc").offset(at).limit(500).get();
      seen.push(...page.docs.map((d: any) => d.data().n));
      if (page.size < 500) break;
    }
    expect(seen).toEqual(Array.from({ length: 2100 }, (_, i) => i));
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

  it("getAll reads in batches and answers in the order asked, with duplicates and missing documents", async () => {
    for (let i = 0; i < 250; i++) rows.set(key("seats", `s${i}`), { collection: "seats", id: `s${i}`, data: { i } });
    rows.set(key("runs", "s1"), { collection: "runs", id: "s1", data: { i: "run" } });
    const refs = [
      ...Array.from({ length: 250 }, (_, i) => db.collection("seats").doc(`s${249 - i}`)),
      db.collection("runs").doc("s1"),
      db.collection("seats").doc("not-there"),
      db.collection("seats").doc("s7"),
    ];
    requests = 0;
    const snaps = await db.getAll(...refs);
    expect(requests).toBe(4); // 251 seats in three, one run
    expect(snaps.slice(0, 250).map((s) => s.data()!.i)).toEqual(Array.from({ length: 250 }, (_, i) => 249 - i));
    expect(snaps[250]!.data()).toEqual({ i: "run" });
    expect(snaps[251]!.exists).toBe(false);
    expect(snaps[251]!.data()).toBeUndefined();
    expect(snaps[252]!.data()).toEqual({ i: 7 });
    expect(snaps.map((s) => s.id)).toEqual(refs.map((r) => r.id));
  });

  it("getAll fails as a whole when one batch fails, never reporting its documents as missing", async () => {
    failOnId = "s180";
    const refs = Array.from({ length: 250 }, (_, i) => db.collection("seats").doc(`s${i}`));
    await expect(db.getAll(...refs)).rejects.toThrow("database busy");
    failOnId = null;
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

  it("lets work on its own records go on while a booking waits for the database", async () => {
    type Line = { runTransactionOn: <T>(key: string, fn: () => Promise<T>) => Promise<T> };
    const own = db as unknown as Line;
    let release!: () => void;
    const stalled = db.runTransaction(() => new Promise<void>((r) => { release = r; }));
    const order: string[] = [];
    // Signing in counts requests and wrong PINs on records of its own: neither may wait for the stalled booking.
    await own.runTransactionOn("rate:a", async () => { order.push("a1"); });
    // The same key still takes turns, also after a failure.
    const slow = own.runTransactionOn("quick:x", async () => { await new Promise((r) => setTimeout(r, 20)); order.push("x1"); throw new Error("no"); });
    const next = own.runTransactionOn("quick:x", async () => { order.push("x2"); });
    await own.runTransactionOn("quick:y", async () => { order.push("y1"); });
    await expect(slow).rejects.toThrow("no");
    await next;
    expect(order).toEqual(["a1", "y1", "x1", "x2"]);
    release();
    await stalled;
  });
});
