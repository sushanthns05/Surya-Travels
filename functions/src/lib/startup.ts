/**
 * The host stops the server after a while without visitors and starts it again for the next one, who is then waiting.
 * It also starts it for each new version, but then the old server goes on answering until the new one opens. So:
 * after a stop the server opens at once and loads trains and buses afterwards; a new version loads them first.
 */
import { db } from "./firebase";

const ref = () => db().collection("meta").doc("server");
const commit = () => process.env.RENDER_GIT_COMMIT || null;

/** Whether this version was already running before, so nobody else is answering now. Never waits long. */
export async function wokeUp(maxMs = 3_000): Promise<boolean> {
  const mine = commit();
  if (!mine) return false;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<boolean>((r) => (timer = setTimeout(() => r(false), maxMs)));
  const same = ref().get().then((s) => (s.data() as { commit?: string } | undefined)?.commit === mine, () => false);
  return Promise.race([same, late]).finally(() => clearTimeout(timer));
}

/** Notes the version once it is open. */
export async function noteOpened(): Promise<void> {
  if (commit()) await ref().set({ commit: commit() }).catch(() => undefined);
}

/** Shown on /health: how long starting took, in milliseconds since the program began. */
export const startup: { woke: boolean | null; openMs: number | null; catalogueMs: number | null } = { woke: null, openMs: null, catalogueMs: null };
/** The last sign-in requests: which, how long the server took and how long ago. Nothing about who. */
const recent: { op: string; ms: number; ok: boolean; at: number }[] = [];
export function noteSignIn(op: string, ms: number, ok: boolean) {
  if (!/^(quickSignIn|signInCheck$|createUserProfile$)/.test(op)) return;
  recent.unshift({ op, ms, ok, at: Date.now() });
  recent.length = Math.min(recent.length, 12);
}
export const recentSignIns = () => recent.map(({ at, ...r }) => ({ ...r, agoS: Math.round((Date.now() - at) / 1000) }));
export const sinceStart = () => Math.round(process.uptime() * 1000);
