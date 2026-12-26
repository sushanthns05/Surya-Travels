// Builds the Android app with the Gradle wrapper on any OS:
//   npm run android:build               debug APK, for trying it on a phone
//   npm run android:build -- release    signed APK for GitHub Releases, named after the version in package.json
//   npm run android:build -- bundle     signed bundle (.aab) for Google Play
// The last two need the signing key: docs/MOBILE_APP.md, "Signing key".
import { spawnSync } from "node:child_process";
import { copyFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { apkUrl } from "./release-plugin.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const androidDir = path.join(root, "android");
const out = "android/app/build/outputs";
const kind = process.argv.includes("release") ? "release" : process.argv.includes("bundle") ? "bundle" : "debug";
const isWin = process.platform === "win32";
const res = spawnSync(isWin ? "gradlew.bat" : "./gradlew", [{ release: "assembleRelease", bundle: "bundleRelease", debug: "assembleDebug" }[kind]], { cwd: androidDir, stdio: "inherit", shell: isWin });
if (res.status === 0) {
  if (kind === "debug") console.log(`\nDebug APK: ${out}/apk/debug/app-debug.apk`);
  if (kind === "bundle") console.log(`\nRelease bundle: ${out}/bundle/release/app-release.aab`);
  if (kind === "release") {
    const { version } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    const apk = `${out}/apk/release/surya-travels-${version}.apk`;
    copyFileSync(path.join(root, out, "apk/release/app-release.apk"), path.join(root, apk));
    console.log(`\nSigned APK: ${apk}\nPut it on GitHub Releases:\n  gh release create v${version} ${apk} --title "Surya Travels ${version}" --notes "Android app ${version}"\nIt will be at ${apkUrl(version)}\nThen set "apk": "${version}" in release.json, build and publish the website.`);
  }
}
process.exit(res.status ?? 1);
