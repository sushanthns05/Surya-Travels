/**
 * Writes three files into every build:
 *   version.json   what an installed app or website compares itself with
 *   files.json     every file of this version with its size and SHA-256, so it can be saved whole and checked
 *   precache.json  the same, but with no files. Versions 1.1.0 and 1.1.1 download a new version by themselves from
 *                  this name as soon as they see one; given nothing to download, they offer "Install update", which
 *                  loads the new version from the website. Downloads wait for the customer now (files.json).
 * The version number comes from package.json, everything else from release.json.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const APK_BASE = "https://github.com/sushanthns05/Surya-Travels/releases/download";
export const apkUrl = (v) => `${APK_BASE}/v${v}/surya-travels-${v}.apk`;
/** Never saved on devices: the update files themselves, and what only search engines and link previews read. */
const SKIP = new Set(["sw.js", "version.json", "files.json", "precache.json", "robots.txt", "sitemap.xml", "og-image.png"]);
const VERSION = /^\d+\.\d{1,2}\.\d{1,2}$/;

export function readRelease(root) {
  const { version } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  const r = JSON.parse(readFileSync(path.join(root, "release.json"), "utf8"));
  if (!VERSION.test(version)) throw new Error(`package.json: "${version}" must look like 1.2.3, with at most two digits after each dot (Android's versionCode is made from it).`);
  for (const k of ["lastRequired", "apk"]) if (r[k] !== null && !VERSION.test(r[k])) throw new Error(`release.json: "${k}" must be null or a version such as 1.2.3.`);
  for (const l of ["en", "hi", "kn"]) if (!r.notes?.[l]?.length) throw new Error(`release.json: write the release notes in "${l}" too.`);
  return { version, required: r.required === true, minVersion: r.required === true ? version : r.lastRequired, notes: r.notes, apk: r.apk && { version: r.apk, url: apkUrl(r.apk) } };
}

function list(dir, base = "") {
  return readdirSync(path.join(dir, base), { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? list(dir, `${base}${f.name}/`) : [`${base}${f.name}`]));
}
export function writeReleaseFiles(root, dist, release = readRelease(root)) {
  const files = list(dist).filter((f) => !SKIP.has(f)).sort().map((f) => {
    const body = readFileSync(path.join(dist, f));
    return [`/${f}`, body.length, createHash("sha256").update(body).digest("hex")];
  });
  const build = createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, 16);
  writeFileSync(path.join(dist, "files.json"), JSON.stringify({ version: release.version, build, files }));
  writeFileSync(path.join(dist, "precache.json"), JSON.stringify({ version: release.version, build, files: [] }));
  writeFileSync(path.join(dist, "version.json"), JSON.stringify({ version: release.version, build, required: release.required, minVersion: release.minVersion, notes: release.notes, apk: release.apk }, null, 2));
}

export function releasePlugin(root) {
  let dist = path.join(root, "dist");
  return {
    name: "surya-release",
    apply: "build",
    configResolved(c) { dist = path.resolve(c.root, c.build.outDir); },
    closeBundle() { if (existsSync(path.join(dist, "index.html"))) writeReleaseFiles(root, dist); },
  };
}
