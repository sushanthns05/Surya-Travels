/**
 * The website's data access, in the shape of the Firestore modular API it used to call directly. Every read and
 * write goes through the Surya Travels API (dataGet / dataQuery / dataWrite), which applies the access rules on
 * the server, so the website works whichever database the server uses. Live listeners poll while the tab is open.
 */
import { callApi } from "./api";

type Dict = Record<string, unknown>;
export type DocumentData = Record<string, any>;

/** Firestore-like timestamp for values the server sends as { __ts }. */
export class Timestamp {
  constructor(private readonly ms: number) {}
  toMillis() {
    return this.ms;
  }
  toDate() {
    return new Date(this.ms);
  }
  get seconds() {
    return Math.floor(this.ms / 1000);
  }
  get nanoseconds() {
    return (this.ms % 1000) * 1e6;
  }
  static fromMillis(ms: number) {
    return new Timestamp(ms);
  }
  static now() {
    return new Timestamp(Date.now());
  }
}

function hydrate(v: unknown): unknown {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(hydrate);
  const o = v as Dict;
  if (typeof o.__ts === "number" && Object.keys(o).length === 1) return new Timestamp(o.__ts);
  const r: Dict = {};
  for (const [k, x] of Object.entries(o)) r[k] = hydrate(x);
  return r;
}
function serialize(v: unknown): unknown {
  if (v instanceof Timestamp) return { __ts: v.toMillis() };
  if (v instanceof Date) return { __ts: v.getTime() };
  if (Array.isArray(v)) return v.map(serialize);
  if (v && typeof v === "object") {
    if ((v as { __serverTimestamp?: boolean }).__serverTimestamp) return undefined; // the server stamps its own times
    const r: Dict = {};
    for (const [k, x] of Object.entries(v as Dict)) {
      const s = serialize(x);
      if (s !== undefined) r[k] = s;
    }
    return r;
  }
  return v;
}

/** Stand-in for the Firestore instance (kept so call sites read the same). */
export const db = { kind: "surya-api" } as const;
export type Firestore = typeof db;

export interface CollectionReference {
  type: "collection";
  path: string[];
  id: string;
}
export interface DocumentReference {
  type: "document";
  path: string[];
  id: string;
}
export type QueryConstraint =
  | { kind: "where"; field: string; op: string; value: unknown }
  | { kind: "orderBy"; field: string; dir: "asc" | "desc" }
  | { kind: "limit"; n: number }
  | { kind: "startAfter"; offset: number };
export interface Query {
  type: "query";
  path: string[];
  constraints: QueryConstraint[];
}
export type Unsubscribe = () => void;

export interface DocumentSnapshot<T = DocumentData> {
  id: string;
  ref: DocumentReference;
  exists(): boolean;
  data(): T | undefined;
  /** Position in the query result, used by startAfter. */
  readonly _offset?: number;
}
export interface QuerySnapshot<T = DocumentData> {
  docs: (DocumentSnapshot<T> & { data(): T })[];
  size: number;
  empty: boolean;
}

const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => b.toString(16).padStart(2, "0")).join("");

export function collection(_db: Firestore | DocumentReference, ...segments: string[]): CollectionReference {
  const base = "type" in _db && _db.type === "document" ? _db.path : [];
  const path = [...base, ...segments.flatMap((s) => s.split("/"))];
  return { type: "collection", path, id: path[path.length - 1]! };
}
export function doc(parent: Firestore | CollectionReference, ...segments: string[]): DocumentReference {
  const base = "type" in parent && parent.type === "collection" ? parent.path : [];
  const path = [...base, ...segments.flatMap((s) => s.split("/"))];
  if (path.length % 2 === 1) path.push(randomId());
  return { type: "document", path, id: path[path.length - 1]! };
}
export const where = (field: string, op: string, value: unknown): QueryConstraint => ({ kind: "where", field, op, value });
export const orderBy = (field: string, dir: "asc" | "desc" = "asc"): QueryConstraint => ({ kind: "orderBy", field, dir });
export const limit = (n: number): QueryConstraint => ({ kind: "limit", n });
export const startAfter = (snap: DocumentSnapshot): QueryConstraint => ({ kind: "startAfter", offset: (snap._offset ?? -1) + 1 });
export function query(base: CollectionReference | Query, ...constraints: QueryConstraint[]): Query {
  return base.type === "query" ? { ...base, constraints: [...base.constraints, ...constraints] } : { type: "query", path: base.path, constraints };
}
export const serverTimestamp = () => ({ __serverTimestamp: true });

function snapshot<T>(ref: DocumentReference, data: Dict | null, offset?: number): DocumentSnapshot<T> {
  const value = data ? (hydrate(data) as T) : undefined;
  return { id: ref.id, ref, exists: () => value !== undefined, data: () => value, _offset: offset };
}

export async function getDoc<T = DocumentData>(ref: DocumentReference): Promise<DocumentSnapshot<T>> {
  const r = await callApi<{ exists: boolean; data: Dict | null }>("publicApi", "dataGet", { path: ref.path });
  return snapshot<T>(ref, r.exists ? r.data : null);
}

export async function getDocs<T = DocumentData>(q: Query | CollectionReference): Promise<QuerySnapshot<T>> {
  const cs = q.type === "query" ? q.constraints : [];
  const lim = [...cs].reverse().find((c) => c.kind === "limit") as { n: number } | undefined;
  const after = [...cs].reverse().find((c) => c.kind === "startAfter") as { offset: number } | undefined;
  const offset = after?.offset ?? 0;
  const r = await callApi<{ docs: { id: string; data: Dict }[] }>("publicApi", "dataQuery", {
    path: q.path,
    where: cs.filter((c) => c.kind === "where").map((c) => [c.field, c.op, serialize(c.value)]),
    orderBy: cs.filter((c) => c.kind === "orderBy").map((c) => [c.field, c.dir]),
    limit: Math.min(lim?.n ?? 1000, 1000),
    offset,
  });
  const docs = r.docs.map((d, i) => snapshot<T>({ type: "document", path: [...q.path, d.id], id: d.id }, d.data, offset + i) as DocumentSnapshot<T> & { data(): T });
  return { docs, size: docs.length, empty: docs.length === 0 };
}

async function write(action: "add" | "update" | "delete", path: string[], data?: Dict) {
  return callApi<{ id: string }>("publicApi", "dataWrite", { action, path, ...(data ? { data: serialize(data) } : {}) });
}
export async function addDoc(col: CollectionReference, data: Dict): Promise<DocumentReference> {
  const r = await write("add", col.path, data);
  return { type: "document", path: [...col.path, r.id], id: r.id };
}
export async function updateDoc(ref: DocumentReference, data: Dict): Promise<void> {
  await write("update", ref.path, data);
}
export async function deleteDoc(ref: DocumentReference): Promise<void> {
  await write("delete", ref.path);
}

/** Live view of a document: polls every few seconds while the page is visible, calling back on changes. */
export function onSnapshot<T = DocumentData>(ref: DocumentReference, next: (s: DocumentSnapshot<T>) => void, error?: (e: { code: string; message: string }) => void, everyMs = 4000): Unsubscribe {
  let stopped = false;
  let last = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    if (typeof document === "undefined" || document.visibilityState !== "hidden") {
      try {
        const r = await callApi<{ exists: boolean; data: Dict | null }>("publicApi", "dataGet", { path: ref.path });
        const key = JSON.stringify(r);
        if (!stopped && key !== last) {
          last = key;
          next(snapshot<T>(ref, r.exists ? r.data : null));
        }
      } catch (e) {
        if (!stopped) error?.(e as { code: string; message: string });
      }
    }
    if (!stopped) timer = setTimeout(tick, everyMs);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
