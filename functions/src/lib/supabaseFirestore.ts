import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";
import { supabase } from "./supabase";

const TABLE = "app_documents";

type Dict = Record<string, unknown>;

function getByPath(obj: Dict | undefined, fieldPath: string): unknown {
  if (!obj) return undefined;
  const parts = fieldPath.split(".");
  let cur: unknown = obj;
  for (const p of parts) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Dict)[p];
  }
  return cur;
}

function setByPath(obj: Dict, fieldPath: string, value: unknown): void {
  const parts = fieldPath.split(".");
  let cur: Dict = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i]!;
    if (cur[k] === null || typeof cur[k] !== "object" || Array.isArray(cur[k])) {
      cur[k] = {};
    }
    cur = cur[k] as Dict;
  }
  cur[parts[parts.length - 1]!] = value;
}

function deleteByPath(obj: Dict, fieldPath: string): void {
  const parts = fieldPath.split(".");
  let cur: Dict = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i]!;
    if (cur[k] === null || typeof cur[k] !== "object") return;
    cur = cur[k] as Dict;
  }
  delete cur[parts[parts.length - 1]!];
}

function isPlainObject(v: unknown): v is Dict {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function makeTimestamp(ms: number) {
  return {
    seconds: Math.floor(ms / 1000),
    nanoseconds: (ms % 1000) * 1_000_000,
    toMillis: () => ms,
    toDate: () => new Date(ms),
    toJSON: () => new Date(ms).toISOString(),
  };
}

function hydrateTimestamps(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(hydrateTimestamps);
  if (isPlainObject(val)) {
    if (typeof val.__ts === "number" && Object.keys(val).length === 1) {
      return makeTimestamp(val.__ts);
    }
    const out: Dict = {};
    for (const [k, v] of Object.entries(val)) out[k] = hydrateTimestamps(v);
    return out;
  }
  return val;
}

function applyFieldTransform(existingVal: unknown, incoming: unknown, nowMs: number): { skip?: boolean; del?: boolean; value?: unknown } {
  if (incoming === undefined) return { skip: true };
  if (incoming !== null && typeof incoming === "object") {
    const ctor = (incoming as { constructor?: { name?: string } }).constructor?.name ?? "";
    const anyVal = incoming as { operand?: unknown; elements?: unknown[] };
    if (ctor === "ServerTimestampTransform") {
      return { value: { __ts: nowMs } };
    }
    if (ctor === "DeleteTransform") {
      return { del: true };
    }
    if (ctor === "NumericIncrementTransform") {
      const base = typeof existingVal === "number" ? existingVal : 0;
      const delta = typeof anyVal.operand === "number" ? anyVal.operand : 0;
      return { value: base + delta };
    }
    if (ctor === "ArrayUnionTransform") {
      const arr = Array.isArray(existingVal) ? [...existingVal] : [];
      for (const el of anyVal.elements ?? []) {
        const clean = serializeValue(el, nowMs);
        if (!arr.some((x) => JSON.stringify(x) === JSON.stringify(clean))) arr.push(clean);
      }
      return { value: arr };
    }
    if (ctor === "ArrayRemoveTransform") {
      const arr = Array.isArray(existingVal) ? [...existingVal] : [];
      const toRemove = (anyVal.elements ?? []).map((el) => JSON.stringify(serializeValue(el, nowMs)));
      return { value: arr.filter((x) => !toRemove.includes(JSON.stringify(x))) };
    }
  }
  return { value: serializeValue(incoming, nowMs) };
}

function serializeValue(val: unknown, nowMs: number): unknown {
  if (val === undefined) return undefined;
  if (val === null || typeof val !== "object") return val;
  if (val instanceof Date) return { __ts: val.getTime() };
  if (Array.isArray(val)) return val.map((x) => serializeValue(x, nowMs)).filter((x) => x !== undefined);
  const ctor = (val as { constructor?: { name?: string } }).constructor?.name ?? "";
  if (ctor === "ServerTimestampTransform") return { __ts: nowMs };
  if (ctor === "NumericIncrementTransform") return (val as { operand?: number }).operand ?? 0;
  if (ctor === "Timestamp" && typeof (val as { toMillis?: () => number }).toMillis === "function") {
    return { __ts: (val as { toMillis: () => number }).toMillis() };
  }
  if (!isPlainObject(val)) return val;
  const out: Dict = {};
  for (const [k, v] of Object.entries(val)) {
    const t = applyFieldTransform(undefined, v, nowMs);
    if (t.skip || t.del) continue;
    out[k] = t.value;
  }
  return out;
}

function mergeDocData(existing: Dict, incoming: Dict, merge: boolean, useDotPaths: boolean, nowMs: number): Dict {
  const base: Dict = merge ? structuredClone(existing) : {};
  for (const [k, v] of Object.entries(incoming)) {
    const current = useDotPaths ? getByPath(base, k) : base[k];
    const t = applyFieldTransform(current, v, nowMs);
    if (t.skip) continue;
    if (t.del) {
      if (useDotPaths) deleteByPath(base, k);
      else delete base[k];
      continue;
    }
    if (merge && !useDotPaths && isPlainObject(current) && isPlainObject(v)) {
      base[k] = mergeDocData(current, v, true, false, nowMs);
    } else if (useDotPaths) {
      setByPath(base, k, t.value);
    } else {
      base[k] = t.value;
    }
  }
  return base;
}

function comparable(v: unknown): string | number | boolean {
  if (isPlainObject(v) && typeof v.__ts === "number") return v.__ts;
  if (typeof v === "object" && v !== null && typeof (v as { toMillis?: () => number }).toMillis === "function") {
    return (v as { toMillis: () => number }).toMillis();
  }
  if (typeof v === "number" || typeof v === "boolean" || typeof v === "string") return v;
  return String(v ?? "");
}

function matchesFilter(data: Dict, field: string, op: string, target: unknown): boolean {
  const raw = getByPath(data, field);
  switch (op) {
    case "==":
      return raw === target || comparable(raw) === comparable(target);
    case "!=":
      return raw !== target && comparable(raw) !== comparable(target);
    case "<":
      return raw !== undefined && comparable(raw) < comparable(target);
    case "<=":
      return raw !== undefined && comparable(raw) <= comparable(target);
    case ">":
      return raw !== undefined && comparable(raw) > comparable(target);
    case ">=":
      return raw !== undefined && comparable(raw) >= comparable(target);
    case "in":
      return Array.isArray(target) && target.includes(raw);
    case "not-in":
      return Array.isArray(target) && !target.includes(raw);
    case "array-contains":
      return Array.isArray(raw) && raw.includes(target);
    case "array-contains-any":
      return Array.isArray(raw) && Array.isArray(target) && raw.some((x) => target.includes(x));
    default:
      return false;
  }
}

function client() {
  const sb = supabase();
  if (!sb) throw new Error("Supabase client is not configured (missing SUPABASE_SERVICE_ROLE_KEY).");
  return sb;
}

class SbDocSnapshot {
  public readonly createTime: ReturnType<typeof makeTimestamp>;
  public readonly updateTime: ReturnType<typeof makeTimestamp>;
  constructor(
    public readonly id: string,
    public readonly ref: SbDocRef,
    private readonly raw: Dict | null,
    updatedAtMs: number = Date.now(),
  ) {
    const rawCreated = raw && isPlainObject(raw.createdAt) && typeof raw.createdAt.__ts === "number" ? raw.createdAt.__ts : updatedAtMs;
    this.createTime = makeTimestamp(rawCreated);
    this.updateTime = makeTimestamp(updatedAtMs);
  }
  get exists(): boolean {
    return this.raw !== null;
  }
  data(): Dict | undefined {
    return this.raw === null ? undefined : (hydrateTimestamps(this.raw) as Dict);
  }
  get(field: string): unknown {
    return this.raw === null ? undefined : hydrateTimestamps(getByPath(this.raw, field));
  }
}

class SbDocRef {
  public readonly path: string;
  constructor(
    public readonly collectionPath: string,
    public readonly id: string,
  ) {
    this.path = `${collectionPath}/${id}`;
  }
  collection(subName: string): SbQuery {
    return new SbQuery(`${this.path}/${subName}`);
  }
  async get(): Promise<SbDocSnapshot> {
    const { data, error } = await client()
      .from(TABLE)
      .select("data")
      .eq("collection", this.collectionPath)
      .eq("id", this.id)
      .maybeSingle();
    if (error) throw new Error(`[supabase] get ${this.path}: ${error.message}`);
    return new SbDocSnapshot(this.id, this, data ? (data.data as Dict) : null);
  }
  async set(incoming: Dict, opts?: { merge?: boolean }): Promise<void> {
    const nowMs = Date.now();
    let existing: Dict = {};
    if (opts?.merge) {
      const snap = await this.get();
      existing = snap.exists ? ((snap as unknown as { raw: Dict }).raw ?? {}) : {};
    }
    const next = mergeDocData(existing, incoming, Boolean(opts?.merge), false, nowMs);
    const { error } = await client().from(TABLE).upsert(
      { collection: this.collectionPath, id: this.id, data: next, updated_at: new Date(nowMs).toISOString() },
      { onConflict: "collection,id" },
    );
    if (error) throw new Error(`[supabase] set ${this.path}: ${error.message}`);
  }
  /** Like Firestore: fails if the document already exists. */
  async create(incoming: Dict): Promise<void> {
    const nowMs = Date.now();
    const next = mergeDocData({}, incoming, false, false, nowMs);
    const { error } = await client()
      .from(TABLE)
      .insert({ collection: this.collectionPath, id: this.id, data: next, updated_at: new Date(nowMs).toISOString() });
    if (error) throw new Error(error.code === "23505" ? `Document already exists: ${this.path}` : `[supabase] create ${this.path}: ${error.message}`);
  }
  async update(patch: Dict): Promise<void> {
    const snap = await this.get();
    if (!snap.exists) throw new Error(`Document not found: ${this.path}`);
    const nowMs = Date.now();
    const existing = ((snap as unknown as { raw: Dict }).raw ?? {}) as Dict;
    const next = mergeDocData(existing, patch, true, true, nowMs);
    const { error } = await client()
      .from(TABLE)
      .update({ data: next, updated_at: new Date(nowMs).toISOString() })
      .eq("collection", this.collectionPath)
      .eq("id", this.id);
    if (error) throw new Error(`[supabase] update ${this.path}: ${error.message}`);
  }
  async delete(): Promise<void> {
    const { error } = await client()
      .from(TABLE)
      .delete()
      .eq("collection", this.collectionPath)
      .eq("id", this.id);
    if (error) throw new Error(`[supabase] delete ${this.path}: ${error.message}`);
  }
}

interface FilterSpec {
  field: string;
  op: string;
  value: unknown;
}
interface OrderSpec {
  field: string;
  dir: "asc" | "desc";
}

class SbQuery {
  constructor(
    protected readonly collectionPath: string,
    protected readonly filters: FilterSpec[] = [],
    protected readonly orders: OrderSpec[] = [],
    protected readonly maxDocs: number | null = null,
    protected readonly skip = 0,
  ) {}
  doc(id?: string): SbDocRef {
    return new SbDocRef(this.collectionPath, id || crypto.randomBytes(10).toString("hex"));
  }
  async add(incoming: Dict): Promise<SbDocRef> {
    const ref = this.doc();
    await ref.set(incoming);
    return ref;
  }
  where(field: string, op: string, value: unknown): SbQuery {
    return new SbQuery(this.collectionPath, [...this.filters, { field, op, value }], this.orders, this.maxDocs, this.skip);
  }
  orderBy(field: string, dir: "asc" | "desc" = "asc"): SbQuery {
    return new SbQuery(this.collectionPath, this.filters, [...this.orders, { field, dir }], this.maxDocs, this.skip);
  }
  select(..._fields: string[]): SbQuery {
    return this;
  }
  /** Leaves out the first n documents: "Load more" asks for the next page this way. */
  offset(n: number): SbQuery {
    return new SbQuery(this.collectionPath, this.filters, this.orders, this.maxDocs, n);
  }
  limit(n: number): SbQuery {
    return new SbQuery(this.collectionPath, this.filters, this.orders, n, this.skip);
  }
  count() {
    return {
      get: async () => {
        const snap = await this.get();
        return { data: () => ({ count: snap.size }) };
      },
    };
  }
  async get(): Promise<{ empty: boolean; size: number; docs: SbDocSnapshot[] }> {
    // PostgREST returns at most 1,000 rows per request (the project's max-rows setting), so read in pages.
    const PAGE = 1000;
    const readPage = async (from: number) => {
      const { data, error } = await client()
        .from(TABLE)
        .select("id,data")
        .eq("collection", this.collectionPath)
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw new Error(`[supabase] query ${this.collectionPath}: ${error.message}`);
      return (data ?? []) as Array<{ id: string; data: Dict }>;
    };
    let rows = await readPage(0);
    // Large collections (the train catalogue) go on three pages at a time, which loads them much sooner.
    for (let from = PAGE, more = rows.length === PAGE; more; from += 3 * PAGE) {
      const pages = await Promise.all([0, 1, 2].map((i) => readPage(from + i * PAGE)));
      rows = rows.concat(...pages);
      more = pages[2]!.length === PAGE;
    }
    for (const f of this.filters) {
      rows = rows.filter((r) => matchesFilter(r.data, f.field, f.op, f.value));
    }
    if (this.orders.length > 0) {
      rows.sort((a, b) => {
        for (const o of this.orders) {
          const va = o.field === "__name__" ? a.id : comparable(getByPath(a.data, o.field));
          const vb = o.field === "__name__" ? b.id : comparable(getByPath(b.data, o.field));
          if (va < vb) return o.dir === "asc" ? -1 : 1;
          if (va > vb) return o.dir === "asc" ? 1 : -1;
        }
        return 0;
      });
    }
    if (this.skip || this.maxDocs !== null) rows = rows.slice(this.skip, this.maxDocs === null ? undefined : this.skip + this.maxDocs);
    const docs = rows.map((r) => new SbDocSnapshot(r.id, new SbDocRef(this.collectionPath, r.id), r.data));
    return { empty: docs.length === 0, size: docs.length, docs };
  }
}

class SbWriteBatch {
  private ops: Array<() => Promise<void>> = [];
  set(ref: SbDocRef, data: Dict, opts?: { merge?: boolean }) {
    this.ops.push(() => ref.set(data, opts));
    return this;
  }
  update(ref: SbDocRef, patch: Dict) {
    this.ops.push(() => ref.update(patch));
    return this;
  }
  delete(ref: SbDocRef) {
    this.ops.push(() => ref.delete());
    return this;
  }
  async commit(): Promise<void> {
    const CHUNK = 25;
    for (let i = 0; i < this.ops.length; i += CHUNK) {
      await Promise.all(this.ops.slice(i, i + CHUNK).map((op) => op()));
    }
    this.ops = [];
  }
}

const txContext = new AsyncLocalStorage<true>();
let txQueue: Promise<unknown> = Promise.resolve();
function serialized<T>(work: () => Promise<T>): Promise<T> {
  if (txContext.getStore()) return work();
  const run = txQueue.then(() => txContext.run(true, work));
  txQueue = run.catch(() => undefined);
  return run;
}

/** Lines of their own, one per key: work with the same key waits its turn, everything else goes on. */
const lines = new Map<string, Promise<unknown>>();
function inLine<T>(key: string, work: () => Promise<T>): Promise<T> {
  const run = (lines.get(key) ?? Promise.resolve()).then(work);
  const tail: Promise<unknown> = run.catch(() => undefined).then(() => { if (lines.get(key) === tail) lines.delete(key); });
  lines.set(key, tail);
  return run;
}

/** Ids asked for in one request: keeps the address short and well under the 1,000-row limit. */
const IDS_PER_READ = 100;

/**
 * Reads many documents with one request per 100 ids instead of one each (a busy search needs hundreds). Results come
 * back in the order of `refs`; a document that is not there gives a snapshot with exists === false. If any request
 * fails, all of it fails: a missing seat record means "nothing sold yet", so an error must never look like one.
 */
async function readMany(refs: SbDocRef[]): Promise<SbDocSnapshot[]> {
  const wanted = new Map<string, Set<string>>();
  for (const r of refs) {
    const ids = wanted.get(r.collectionPath) ?? new Set<string>();
    ids.add(r.id);
    wanted.set(r.collectionPath, ids);
  }
  const found = new Map<string, Dict>();
  const reads: Promise<void>[] = [];
  for (const [collectionPath, set] of wanted) {
    const ids = [...set];
    for (let i = 0; i < ids.length; i += IDS_PER_READ) {
      const read = async (chunk: string[]) => {
        const { data, error } = await client().from(TABLE).select("id,data").eq("collection", collectionPath).in("id", chunk);
        if (error || !data) throw new Error(`[supabase] getAll ${collectionPath}: ${error?.message ?? "no answer"}`);
        for (const row of data as Array<{ id: string; data: Dict }>) found.set(`${collectionPath}/${row.id}`, row.data);
      };
      reads.push(read(ids.slice(i, i + IDS_PER_READ)));
    }
  }
  await Promise.all(reads);
  return refs.map((r) => new SbDocSnapshot(r.id, r, found.get(r.path) ?? null));
}

/** Minimal Firestore-compatible wrapper backed by Supabase Postgres (`public.app_documents`). */
export function createSupabaseFirestore(): Firestore {
  const adapter = {
    collection: (name: string) => new SbQuery(name),
    doc: (fullPath: string) => {
      const idx = fullPath.lastIndexOf("/");
      if (idx === -1) throw new Error(`Invalid document path: ${fullPath}`);
      return new SbDocRef(fullPath.slice(0, idx), fullPath.slice(idx + 1));
    },
    batch: () => new SbWriteBatch(),
    getAll: async (...refs: SbDocRef[]) => {
      if (refs.length === 0) return [];
      return readMany(refs);
    },
    runTransaction: <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => serialized(() => runTx(fn)),
    /** See runTransactionOn() in firebase.ts. */
    runTransactionOn: <T>(key: string, fn: (tx: unknown) => Promise<T>): Promise<T> => inLine(key, () => runTx(fn)),
    settings: () => undefined,
  };
  /**
   * Postgres via PostgREST has no Firestore-style transactions, so transactions on this server run one at a time
   * (the API runs as a single instance): two customers can never be given the same berth or seat. A transaction
   * started from inside another runs directly instead of waiting for itself.
   */
  const runTx = async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
    {
      const pending: Array<() => Promise<void>> = [];
      const tx = {
        get: (target: SbDocRef | SbQuery) => target.get(),
        set: (ref: SbDocRef, data: Dict, opts?: { merge?: boolean }) => {
          pending.push(() => ref.set(data, opts));
          return tx;
        },
        update: (ref: SbDocRef, patch: Dict) => {
          pending.push(() => ref.update(patch));
          return tx;
        },
        delete: (ref: SbDocRef) => {
          pending.push(() => ref.delete());
          return tx;
        },
      };
      const result = await fn(tx);
      for (const op of pending) await op();
      return result;
    }
  };
  return adapter as unknown as Firestore;
}

