/**
 * "Update available". Nothing changes by itself: on the website the customer taps Download update, then Install update;
 * the Android app opens the download of the new APK, which Android installs. Compared with
 * https://suryatravels.web.app/version.json.
 */
import { useSyncExternalStore } from "react";
import { Capacitor } from "@capacitor/core";
import { isNativeApp, PUBLIC_WEB_ORIGIN } from "@/native/platform";
import { canInstall, install, isSaved, readInstalled, saveVersion, verifySaved, type VersionFiles } from "./installed";
import type { Lang } from "@shared";

export interface VersionInfo {
  version: string;
  build: string;
  required: boolean;
  /** The last required version: whoever has an older one must update, even if newer versions are not required. */
  minVersion: string | null;
  notes: Record<Lang, string[]>;
  apk: { version: string; url: string } | null;
}
export interface UpdateState {
  /** current: nothing newer. waiting: found, not downloaded yet. ready: downloaded, can be installed. installing: the customer chose to install. */
  phase: "current" | "waiting" | "downloading" | "ready" | "installing" | "failed";
  info: VersionInfo | null;
  /** The version on offer. */
  version: string | null;
  /** Downloading: the share done, 0 to 1. Installing: the same, for the install. */
  progress: number;
  /** Downloading: bytes that have come over the internet, of those needed. Files the device already has don't count. */
  bytes: number;
  bytesTotal: number;
  /** Downloading: bytes a second, averaged; 0 until known. */
  speed: number;
  /** Installing: 0 checking the downloaded files, 1 installing, 2 restarting. */
  step: number;
  /** Bookings stop until this update is installed. */
  required: boolean;
  /** "Later" was pressed, not long ago. */
  hidden: boolean;
  checking: boolean;
  /** The last check that the customer asked for got no answer. */
  checkFailed: boolean;
  dialog: boolean;
}

export const APP_VERSION = __APP_VERSION__;
const LATER_KEY = "surya-update-later";
const REQUIRED_KEY = "surya-update-required";
const LATER_MS = 24 * 3600_000;
const CHECK_MS = 30 * 60_000;

export function compareVersions(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number)) as [number[], number[]];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* Only remembered until the page closes. */ } };
/** Remembered, so that a page opened right on the checkout knows it before the first check. */
const wasRequired = () => { const v = read(REQUIRED_KEY); return !!v && compareVersions(v, APP_VERSION) > 0; };

const first = (): UpdateState => ({ phase: "current", info: null, version: null, progress: 0, bytes: 0, bytesTotal: 0, speed: 0, step: 0, required: wasRequired(), hidden: false, checking: false, checkFailed: false, dialog: false });
let state = first();
const listeners = new Set<() => void>();
function put(patch: Partial<UpdateState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export const getUpdate = () => state;
export const useUpdate = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, getUpdate, getUpdate);

/** What leaves this page; replaced in tests. */
export const leave = { reload: () => window.location.reload(), open: (url: string) => void window.open(url, "_blank") };
/**
 * Installing is paced to take this long, on purpose: the real work (checking the files, switching to them, restarting)
 * takes a second or two. Replaced in tests.
 */
export const timing = { installMs: 120_000, majorInstallMs: 180_000 };
/** A major update is one whose first number goes up, such as 1.4.2 → 2.0.0. */
export const isMajorUpdate = (from: string, to: string) => Number(to.split(".")[0]) > Number(from.split(".")[0]);
/** How long the installing screen runs: about 2 minutes, or 3 for a major update. */
export const installTime = (from: string, to: string) => (isMajorUpdate(from, to) ? timing.majorInstallMs : timing.installMs);

/** Pages where an update must not get in the way: seats are held, or money is about to change hands. */
const BUSY = [/^\/checkout\//, /^\/payment\//, /^\/flights\/(book|pay)\//, /^\/buses\/[^/]+\/seats/, /^\/driver\/tracking/];
export const isBusyPage = (path: string) => BUSY.some((r) => r.test(path));

/**
 * The list of a version's files. Versions 1.1.0 and 1.1.1 read /precache.json to download a new version by themselves,
 * so that one is published with no files (scripts/release-plugin.mjs) and this code, which waits for the customer,
 * reads files.json.
 */
const FILE_LIST = "/files.json";

let files: VersionFiles | null = null;
/** False when this browser cannot keep a version (private windows, no service worker): it then always loads the latest. */
let keepsVersions: Promise<boolean> = Promise.resolve(false);

async function getJson<T extends { version: string }>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
  const v = res.ok ? ((await res.json()) as T) : null;
  if (!v || !/^\d+\.\d+\.\d+$/.test(v.version)) throw new Error("No version");
  return v;
}

/** Only one tab downloads; the others wait and then find the files saved. */
const alone = <T>(work: () => Promise<T>): Promise<T> => (navigator.locks ? (navigator.locks.request("surya-update", work) as Promise<T>) : work());

let downloading: Promise<void> | null = null;
export function downloadUpdate(): Promise<void> {
  downloading ??= (async () => {
    put({ phase: "downloading", progress: 0, bytes: 0, bytesTotal: 0, speed: 0 });
    try {
      await alone(async () => {
        const v = await getJson<VersionFiles>(FILE_LIST);
        // Published again a moment ago: the notes on screen would be the wrong ones.
        if (v.version !== state.version) put({ info: await getJson<VersionInfo>("/version.json"), version: v.version });
        // The speed is averaged over half-second steps, so the time left does not jump about.
        // Shown at most every 150 ms, and always the latest count, also when the internet pauses after a burst.
        let shownAt = 0, last = 0, lastAt = performance.now(), speed = 0, later: number | undefined, latest = { done: 0, total: 0 };
        const show = () => {
          later = undefined;
          shownAt = performance.now();
          put({ progress: latest.total ? latest.done / latest.total : 1, bytes: latest.done, bytesTotal: latest.total, speed });
        };
        await saveVersion(v, (done, total) => {
          const now = performance.now();
          if (now - lastAt >= 500) {
            const s = ((done - last) * 1000) / (now - lastAt);
            speed = speed ? speed * 0.7 + s * 0.3 : s;
            [last, lastAt] = [done, now];
          }
          latest = { done, total };
          if (now - shownAt >= 150 || done === total) show();
          else later ??= window.setTimeout(show, 150 - (now - shownAt));
        });
        window.clearTimeout(later);
        show();
        files = v;
      });
      put({ phase: "ready", progress: 1 });
    } catch {
      put({ phase: "failed" });
    }
  })().finally(() => (downloading = null));
  return downloading;
}

/** The very first visit, or after the browser's storage was cleared: save this website for the next visits, without a word. */
async function keepThisVersion(): Promise<void> {
  await alone(async () => {
    // Installed from 1.1.0–1.1.2 with the empty /precache.json, no files are saved: save this version, the one chosen.
    if ((await readInstalled())?.files.length) return;
    const v = await getJson<VersionFiles>(FILE_LIST);
    await saveVersion(v);
    await install(v);
  });
}

function offer(info: VersionInfo, version: string) {
  const [v, until] = (read(LATER_KEY) ?? "").split("|");
  const required = !!info.minVersion && compareVersions(info.minVersion, APP_VERSION) > 0 && compareVersions(version, info.minVersion) >= 0;
  write(REQUIRED_KEY, required ? info.minVersion : null);
  put({ info, version, required, hidden: v === version && Date.now() < Number(until) });
}

let checkedAt = 0;
let checking: Promise<void> | null = null;
/** Looks for a new version. Quiet when there is no answer, unless the customer asked. */
export function checkForUpdate(asked = false): Promise<void> {
  checking ??= (async () => {
    checkedAt = Date.now();
    put({ checking: true, checkFailed: false });
    try {
      const native = isNativeApp();
      const info = await getJson<VersionInfo>(native ? `${PUBLIC_WEB_ORIGIN}/version.json` : "/version.json");
      const version = native ? (Capacitor.getPlatform() === "android" ? info.apk?.version : undefined) : info.version;
      const newer = !!version && compareVersions(version, APP_VERSION) > 0;
      if (!newer) {
        write(REQUIRED_KEY, null);
        put({ phase: "current", info, version: null, required: false });
        if (!native && (await keepsVersions)) void repair().catch(() => undefined);
        return;
      }
      // Already on offer: keep where the customer is (waiting, downloading, failed or ready).
      if (state.version === version && state.phase !== "current") return offer(info, version);
      offer(info, version);
      if (native || !(await keepsVersions)) return put({ phase: "ready" });
      // Downloaded on an earlier visit: it can be installed straight away. Otherwise the customer chooses when to download.
      const saved = await getJson<VersionFiles>(FILE_LIST).then(async (v) => (v.version === version && (await isSaved(v)) ? v : null)).catch(() => null);
      if (saved) {
        files = saved;
        put({ phase: "ready", progress: 1 });
      } else put({ phase: "waiting", progress: 0 });
    } catch {
      put({ checkFailed: asked });
    } finally {
      put({ checking: false });
    }
  })().finally(() => (checking = null));
  return checking;
}

/** This page has the latest version: make sure it is saved whole. */
async function repair(): Promise<void> {
  const record = await readInstalled();
  if (!record?.files.length) return keepThisVersion();
  if (record.version === APP_VERSION && !(await isSaved(record))) await alone(() => saveVersion(record));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The customer's choice, and the only way to a new version. On the website it shows the installing screen: it checks
 * every downloaded file, installs the version and restarts the page, paced to installTime (3 minutes for a major update).
 */
export async function installUpdate(): Promise<void> {
  if (isNativeApp()) {
    if (state.info?.apk) leave.open(state.info.apk.url);
    return;
  }
  if (state.phase === "installing") return;
  const keeps = await keepsVersions;
  // The browser may have cleared the files since they were downloaded.
  if (keeps && (!files || !(await isSaved(files)))) return downloadUpdate();
  const v = files;
  const started = performance.now();
  const ms = installTime(APP_VERSION, state.version ?? APP_VERSION);
  let cap = 0;
  const share = () => Math.min((performance.now() - started) / Math.max(ms, 1), 1);
  put({ phase: "installing", step: 0, progress: 0, dialog: false });
  const tick = window.setInterval(() => put({ progress: Math.min(share(), cap) }), 200);
  /** Waits until this share of the time has passed; the bar does not run ahead of the work. */
  const until = async (end: number) => { cap = end; while (share() < end) await sleep(100); put({ progress: end }); };
  try {
    cap = 0.6;
    if (keeps && v && !(await verifySaved(v, (done, total) => put({ progress: Math.min(share(), (0.6 * done) / total) })))) {
      window.clearInterval(tick);
      return downloadUpdate();
    }
    await until(0.6);
    put({ step: 1 });
    cap = 0.9;
    if (keeps && v) await install(v);
    await until(0.9);
    put({ step: 2 });
    await until(1);
  } catch {
    window.clearInterval(tick);
    return put({ phase: "failed" });
  }
  window.clearInterval(tick);
  leave.reload();
}
export function later() {
  if (state.version) write(LATER_KEY, `${state.version}|${Date.now() + LATER_MS}`);
  put({ hidden: true, dialog: false });
}
export function showUpdateDialog(dialog: boolean) {
  put({ dialog });
  if (dialog && (state.phase === "current" || state.phase === "failed")) void checkForUpdate(true);
}

/** Checks now, every 30 minutes, when the app comes back to the front and when the internet returns. */
export function startUpdates(worker: Promise<boolean>): () => void {
  keepsVersions = worker.then((ok) => ok && canInstall()).catch(() => false);
  const check = () => { if (document.visibilityState === "visible") void checkForUpdate(); };
  // Coming back again and again, as between two apps, does not ask each time.
  const back = () => { if (Date.now() - checkedAt > 60_000) check(); };
  const online = () => { if (state.phase !== "ready") check(); };
  check();
  const timer = window.setInterval(check, CHECK_MS);
  document.addEventListener("visibilitychange", back);
  window.addEventListener("online", online);
  return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", back); window.removeEventListener("online", online); };
}
/** For tests. */
export function resetUpdates() { files = null; checkedAt = 0; state = first(); listeners.forEach((l) => l()); }
