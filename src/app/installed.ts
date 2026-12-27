/**
 * The version of the website kept on this device. A whole version is saved in its own cache; a small record says which
 * one is installed, and public/sw.js serves that one until the record changes. Only two things change it: the
 * customer pressing "Install update", and saved files that turn out to be damaged.
 */
export interface VersionFiles {
  version: string;
  build: string;
  /** Path, size in bytes and SHA-256 of every file. */
  files: [string, number, string][];
}
interface InstalledRecord extends VersionFiles {
  /** Kept as well: another tab may still be open on it, perhaps with a payment in it. */
  previous: string | null;
}

const RECORD_CACHE = "surya-installed";
const RECORD_KEY = "/__installed";
const PREFIX = "surya-v-";
const cacheOf = (version: string) => PREFIX + version;
const ANY = { ignoreVary: true };

export const canInstall = () => "caches" in globalThis && !!globalThis.crypto?.subtle;

export async function readInstalled(): Promise<InstalledRecord | null> {
  try {
    const r = await caches.match(RECORD_KEY, { cacheName: RECORD_CACHE });
    return r ? ((await r.json()) as InstalledRecord) : null;
  } catch {
    return null;
  }
}

/** True when every file of this version is saved. */
export async function isSaved(v: VersionFiles): Promise<boolean> {
  try {
    if (!(await caches.has(cacheOf(v.version)))) return false;
    const have = new Set((await (await caches.open(cacheOf(v.version))).keys()).map((r) => new URL(r.url).pathname));
    return v.files.every(([path]) => have.has(path));
  } catch {
    return false;
  }
}

const sha256 = async (body: ArrayBuffer) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", body))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** The whole body, telling onBytes how much has arrived as it comes in. */
async function readAll(res: Response, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  if (!res.body) {
    const body = await res.arrayBuffer();
    onBytes(body.byteLength);
    return body;
  }
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    parts.push(r.value);
    size += r.value.byteLength;
    onBytes(r.value.byteLength);
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { body.set(p, at); at += p.byteLength; }
  return body.buffer;
}

/** The file from the website, or an error if it is not exactly the one this version needs. */
async function download(path: string, sha: string, build: string, signal?: AbortSignal, onBytes: (n: number) => void = () => undefined): Promise<Response> {
  // Firebase answers /index.html with a redirect to "/", and a redirected answer can't be used to open a page.
  const res = await fetch(`${path === "/index.html" ? "/" : path}?get=${build}`, { cache: "no-store", credentials: "same-origin", signal });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  const body = await readAll(res, onBytes);
  if ((await sha256(body)) !== sha) throw new Error(`${path}: not the expected file`);
  const headers = new Headers(res.headers);
  for (const h of ["content-encoding", "content-length", "vary"]) headers.delete(h);
  return new Response(body, { status: 200, headers });
}

/** True when the saved copy of this file is exactly the one this version needs. */
const matches = async (r: Response | undefined, sha: string) => !!r && (await sha256(await r.clone().arrayBuffer())) === sha;

/**
 * Saves a whole version next to the installed one. Files already saved, now or in a stopped download, and files that
 * are the same in the installed version are not downloaded again. onProgress counts only the bytes that come over the
 * internet, as they arrive. Nothing changes for the customer until install().
 */
export async function saveVersion(v: VersionFiles, onProgress: (done: number, total: number) => void = () => undefined, signal?: AbortSignal): Promise<void> {
  const cache = await caches.open(cacheOf(v.version));
  const needed: VersionFiles["files"] = [];
  for (const f of v.files) {
    const [path, , sha] = f;
    if (await matches(await cache.match(path, ANY), sha)) continue;
    const other = await caches.match(path, ANY);
    if (await matches(other, sha)) await cache.put(path, other!);
    else needed.push(f);
  }
  const total = needed.reduce((n, f) => n + f[1], 0);
  let done = 0;
  onProgress(0, total);
  const queue = [...needed];
  const next = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      const [path, , sha] = f;
      await cache.put(path, await download(path, sha, v.build, signal, (n) => onProgress((done += n), total)));
    }
  };
  // The first failure stops the rest; what is saved stays for the next try.
  await Promise.all(Array.from({ length: 4 }, () => next().catch((e) => { queue.length = 0; throw e; })));
}

/** Checks every saved file of this version against its SHA-256, telling onFile after each one. */
export async function verifySaved(v: VersionFiles, onFile: (done: number, total: number) => void = () => undefined): Promise<boolean> {
  try {
    const cache = await caches.open(cacheOf(v.version));
    let done = 0;
    for (const [path, , sha] of v.files) {
      if (!(await matches(await cache.match(path, ANY), sha))) return false;
      onFile(++done, v.files.length);
    }
    return true;
  } catch {
    return false;
  }
}

/** From now on this version is served. Pages already open stay as they are until they are loaded again. */
export async function install(v: VersionFiles): Promise<void> {
  const before = await readInstalled();
  const previous = before && before.version !== v.version ? before.version : (before?.previous ?? null);
  const record: InstalledRecord = { ...v, previous };
  await (await caches.open(RECORD_CACHE)).put(RECORD_KEY, new Response(JSON.stringify(record), { headers: { "Content-Type": "application/json" } }));
  const keep = new Set([cacheOf(v.version), ...(previous ? [cacheOf(previous)] : [])]);
  // Clearing up is not worth failing for.
  await Promise.all((await caches.keys()).filter((k) => k.startsWith(PREFIX) && !keep.has(k)).map((k) => caches.delete(k))).catch(() => undefined);
}

/**
 * Called when a program file could not be loaded. If the installed copy has lost files (a cleared or damaged cache), it
 * is given up, and the next load brings the latest version from the website. A complete copy is left alone.
 */
export async function dropDamaged(): Promise<void> {
  if (!canInstall()) return;
  const record = await readInstalled();
  if (record && !(await isSaved(record))) await caches.delete(RECORD_CACHE);
}
