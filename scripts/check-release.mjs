/**
 * Runs before every website deploy (firebase.json → hosting.predeploy) and stops one that people could never be offered:
 * customers keep their installed version until the number goes up, so changed files need a new number.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readRelease } from "./release-plugin.mjs";

const num = (v) => v.split(".").reduce((n, x) => n * 1000 + Number(x), 0);
/** What is wrong with publishing `next` over `live` (null when the website has no version yet). */
export function problems(next, live) {
  const out = [];
  if (!live) return out;
  if (next.version === live.version && next.build !== live.build) out.push(`Version ${live.version} is already on the website with different files. Raise "version" in package.json, write the notes in release.json and build again.`);
  if (num(next.version) < num(live.version)) out.push(`The website already has version ${live.version}, which is newer than ${next.version}. To go back to older code, publish it under a higher number.`);
  if (live.minVersion && (!next.minVersion || num(next.minVersion) < num(live.minVersion))) out.push(`Version ${live.minVersion} was a required update. Set "lastRequired": "${live.minVersion}" in release.json, so that people who skipped it still have to update.`);
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const site = "https://suryatravels.web.app";
  const bad = [];
  try {
    const wanted = readRelease(root);
    const next = JSON.parse(readFileSync(path.join(root, "dist/version.json"), "utf8"));
    if (next.version !== wanted.version || JSON.stringify([next.minVersion, next.notes, next.apk]) !== JSON.stringify([wanted.minVersion, wanted.notes, wanted.apk])) bad.push("dist is older than package.json or release.json. Run npm run build first.");
    const res = await fetch(`${site}/version.json?t=${Date.now()}`, { signal: AbortSignal.timeout(20_000) });
    // Before the first release with this feature, Firebase answers with the home page.
    const live = (res.headers.get("content-type") ?? "").includes("json") ? await res.json() : null;
    if (!res.ok) bad.push(`The website answered ${res.status}, so its version is not known. Try again.`);
    bad.push(...problems(next, live));
    if (next.apk) {
      const apk = await fetch(next.apk.url, { method: "HEAD", signal: AbortSignal.timeout(20_000) });
      if (!apk.ok) bad.push(`The Android app ${next.apk.version} is not on GitHub Releases yet (${next.apk.url}). Upload it first, or set "apk" in release.json back to the last one uploaded.`);
    }
    if (!bad.length) console.log(`Release check passed: ${live ? live.version : "no version"} → ${next.version}`);
  } catch (e) {
    bad.push(e instanceof Error ? e.message : String(e));
  }
  for (const b of bad) console.error(`Not published: ${b}`);
  process.exitCode = bad.length ? 1 : 0;
}
