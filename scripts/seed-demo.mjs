#!/usr/bin/env node
/**
 * Development-only demo catalogue seeder.
 *
 *   npm run seed:emulator                 # seeds the local Firestore emulator (default, safe)
 *
 * It inserts ONLY documents that do not exist yet — it never overwrites or deletes anything.
 * It refuses to run against a real project unless FIRESTORE_EMULATOR_HOST is set. For the live site,
 * a Super Admin uses Admin → Settings → "Load demo inventory", which is audited and can be disabled with
 * ALLOW_DEMO_SEED=false.
 */
import { createRequire } from "node:module";
import { existsSync } from "node:fs";

const require = createRequire(import.meta.url);
const args = new Set(process.argv.slice(2));

if (args.has("--emulator")) {
  process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
  process.env.GCLOUD_PROJECT ??= "demo-surya-travels";
}
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error("Refusing to seed: FIRESTORE_EMULATOR_HOST is not set. This script only seeds the local emulator.");
  process.exit(1);
}
if (!existsSync(new URL("../functions/lib/admin/seed.js", import.meta.url))) {
  console.error("Build the functions first: npm --prefix functions run build");
  process.exit(1);
}

process.env.FIRESTORE_DATABASE_ID ??= "suryatravels";
const { initializeApp, getApps } = require("../functions/node_modules/firebase-admin/lib/app/index.js");
if (!getApps().length) initializeApp({ projectId: process.env.GCLOUD_PROJECT });
const { db } = require("../functions/lib/lib/firebase.js");
const { seedDemoCatalog } = require("../functions/lib/admin/seed.js");

const counts = await seedDemoCatalog(db());
console.log(`Seeded demo catalogue into ${process.env.GCLOUD_PROJECT}/${process.env.FIRESTORE_DATABASE_ID} (emulator ${process.env.FIRESTORE_EMULATOR_HOST}):`);
console.table(counts);
process.exit(0);
