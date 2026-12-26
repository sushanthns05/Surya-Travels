/**
 * Program files come from the version saved on the device (installed.ts), so publishing a new one breaks nothing. They can
 * still be missing: before the first version was saved, in a browser that saves none, or after its storage was cleared.
 * The page then refreshes itself, once, and goes on with what the customer had asked for. If the saved version has lost
 * files, the refresh brings the latest version; a complete one is kept.
 */
import { useEffect, useRef } from "react";
import { tr } from "@/i18n";
import { dropDamaged } from "./installed";

const REFRESHED = "surya-refreshed";
const RESUME = "surya-resume";
/** Chrome and Edge, Firefox, Safari, and a file that turned out to be a web page. */
const GONE = /dynamically imported module|importing a module script failed|not a valid javascript mime type|unable to preload css/i;
export const isOldPage = (e: unknown) => e instanceof Error && GONE.test(e.message);

export const page = { reload: () => void dropDamaged().catch(() => undefined).finally(() => window.location.reload()) };
/** False when it would not help: without internet, or when the page was refreshed a moment ago. */
export function refreshForNewRelease(resume?: string): boolean {
  try {
    if (!navigator.onLine || Date.now() - Number(sessionStorage.getItem(REFRESHED) ?? 0) < 60_000) return false;
    sessionStorage.setItem(REFRESHED, String(Date.now()));
    if (resume) sessionStorage.setItem(RESUME, `${Date.now()}|${resume}`);
  } catch {
    return false; // Without storage it could refresh for ever.
  }
  page.reload();
  return true;
}
/** Does the work; on an old page, refreshes and leaves `resume` for useResume. */
export async function orRefresh<T>(resume: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (!isOldPage(e)) throw e;
    if (refreshForNewRelease(resume)) return new Promise<never>(() => undefined);
    throw new Error(tr("This could not be loaded. Check your internet connection, refresh the page and try again."), { cause: e });
  }
}
/** Goes on after the refresh, once the page has its data. `run` answers false when the work belongs to another part. */
export function useResume(ready: boolean, run: (resume: string) => void | false) {
  const latest = useRef(run);
  useEffect(() => { latest.current = run; });
  useEffect(() => {
    if (!ready) return;
    const [at, name] = (sessionStorage.getItem(RESUME) ?? "").split("|");
    if (!name) return;
    if (Date.now() - Number(at) > 120_000 || latest.current(name) !== false) sessionStorage.removeItem(RESUME);
  }, [ready]);
}
