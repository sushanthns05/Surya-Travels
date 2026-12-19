#!/usr/bin/env node
/**
 * Local emulator launcher that works on machines with Java 17.
 *
 * The current Firebase CLI needs Java 21 for the Firestore emulator, while the CLI version that still runs
 * on Java 17 cannot host firebase-functions v7. So this starts two emulator groups:
 *   1. Firestore (+ Emulator UI) with the project's pinned firebase-tools (Java 17 compatible), and
 *   2. Auth + Functions with the globally installed, current firebase-tools,
 * and points the functions at the Firestore emulator. With Java 21 installed you can instead run
 * `firebase emulators:start --project demo-surya-travels` directly.
 */
import { spawn } from "node:child_process";

const PROJECT = "demo-surya-travels";
const shell = process.platform === "win32";
const procs = [];
const run = (name, cmd, args, env = {}) => {
  const p = spawn(cmd, args, { stdio: "inherit", shell, env: { ...process.env, ...env } });
  p.on("exit", (code) => {
    console.log(`[${name}] exited with ${code}`);
    for (const q of procs) if (q !== p && q.exitCode === null) q.kill();
    process.exit(code ?? 0);
  });
  procs.push(p);
};

run("firestore", "npx", ["firebase", "emulators:start", "--only", "firestore", "--project", PROJECT]);
setTimeout(() => {
  run("auth+functions", "firebase", ["emulators:start", "--config", "firebase.emulators-node.json", "--only", "auth,functions", "--project", PROJECT], {
    FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
  });
}, 8000);

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => procs.forEach((p) => p.kill(sig)));
