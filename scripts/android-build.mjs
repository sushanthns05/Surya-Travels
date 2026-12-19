// Builds the Android app with the Gradle wrapper on any OS: `npm run android:build` (debug APK) or
// `npm run android:build -- release` (unsigned release bundle; see docs/MOBILE_APP.md for signing).
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const androidDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "android");
const release = process.argv.includes("release");
const task = release ? "bundleRelease" : "assembleDebug";
const isWin = process.platform === "win32";
const res = spawnSync(isWin ? "gradlew.bat" : "./gradlew", [task], { cwd: androidDir, stdio: "inherit", shell: isWin });
if (res.status === 0) {
  console.log(
    release
      ? "\nRelease bundle: android/app/build/outputs/bundle/release/app-release.aab"
      : "\nDebug APK: android/app/build/outputs/apk/debug/app-debug.apk",
  );
}
process.exit(res.status ?? 1);
