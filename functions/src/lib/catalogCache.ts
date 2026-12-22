/**
 * In-memory copy of the train and bus catalogues. Search and lookup pages read these instead of querying
 * Firestore on every request (a Bengaluru search alone touches hundreds of train documents).
 *
 * The copy is reloaded when an admin changes trains or buses: admin writes bump meta/catalog, which every
 * server checks at most once a minute (one read), so a change shows up everywhere within a minute.
 */
import { FieldValue } from "firebase-admin/firestore";
import { db } from "./firebase";

type Kind = "trains" | "buses";
const CHECK_MS = 60_000;

interface Entry<T> {
  version: number;
  items: T[];
}
const cache: Partial<Record<Kind, Entry<unknown>>> = {};
const loading: Partial<Record<Kind, Promise<Entry<unknown>>>> = {};
let versions: Record<string, number> | null = null;
let checkedAt = 0;
let checking: Promise<void> | null = null;

async function currentVersions(now: number): Promise<Record<string, number>> {
  if (versions && now - checkedAt < CHECK_MS) return versions;
  checking ??= db()
    .collection("meta")
    .doc("catalog")
    .get()
    .then((s) => {
      versions = (s.data() ?? {}) as Record<string, number>;
      checkedAt = Date.now();
    })
    .finally(() => (checking = null));
  await checking;
  return versions!;
}

/** All documents of `kind` (with ids), from memory when the catalogue has not changed. */
export async function catalog<T>(kind: Kind, now = Date.now()): Promise<(T & { id: string })[]> {
  const v = Number((await currentVersions(now))[kind] ?? 0);
  const hit = cache[kind];
  if (hit && hit.version === v) return hit.items as (T & { id: string })[];
  loading[kind] ??= db()
    .collection(kind)
    .get()
    .then((snap) => {
      const entry = { version: v, items: snap.docs.map((d) => ({ id: d.id, ...d.data() })) };
      cache[kind] = entry;
      return entry;
    })
    .finally(() => delete loading[kind]);
  return (await loading[kind]!).items as (T & { id: string })[];
}

/** Loads both catalogues ahead of the first search. Never fails, and gives up waiting after `maxMs`. */
export async function warmCatalog(maxMs: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const loaded = Promise.all([catalog("trains"), catalog("buses")]).then(
    () => true,
    (e) => {
      console.error("Loading the catalogue at start failed", e instanceof Error ? e.message : String(e));
      return false;
    },
  );
  const late = new Promise<boolean>((r) => (timer = setTimeout(() => r(false), maxMs)));
  return Promise.race([loaded, late]).finally(() => clearTimeout(timer));
}

/** Call after trains or buses change: reloads this server's copy now and tells other servers. */
export async function catalogChanged(...kinds: Kind[]): Promise<void> {
  for (const k of kinds) delete cache[k];
  invalidateCaches();
  versions = null;
  await db()
    .collection("meta")
    .doc("catalog")
    .set(Object.fromEntries([...kinds.map((k) => [k, FieldValue.increment(1)]), ["updatedAt", FieldValue.serverTimestamp()]]), { merge: true });
}

const resetters = new Set<() => void>();
/** Registers a short-lived cache to be emptied by invalidateCaches(). */
export function onInvalidate(reset: () => void): void {
  resetters.add(reset);
}
/**
 * Empties every short-lived cache (search results, live activity, running status), so a change an admin just
 * saved, or a booking just made, shows on the website at once. The train/bus catalogue is refreshed separately
 * by catalogChanged() when trains or buses themselves change.
 */
export function invalidateCaches(): void {
  for (const r of resetters) r();
}

/** Short-lived memo for computed results (e.g. search results), keyed by a string. */
export function memo<T>(ttlMs: number, max = 500) {
  const m = new Map<string, { at: number; value: Promise<T> }>();
  onInvalidate(() => m.clear());
  return (key: string, compute: () => Promise<T>, now = Date.now()): Promise<T> => {
    const hit = m.get(key);
    const ttl = process.env.SEARCH_CACHE_MS !== undefined ? Number(process.env.SEARCH_CACHE_MS) : ttlMs;
    if (hit && now - hit.at < ttl) return hit.value;
    const value = compute();
    m.set(key, { at: now, value });
    value.catch(() => m.delete(key));
    if (m.size > max) m.delete(m.keys().next().value as string);
    return value;
  };
}
