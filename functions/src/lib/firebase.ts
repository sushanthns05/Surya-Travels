import { initializeApp, getApps, cert, type ServiceAccount } from "firebase-admin/app";
import { getFirestore, type Firestore, type Transaction } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { supabaseEnabled } from "./supabase";
import { createSupabaseFirestore } from "./supabaseFirestore";

/**
 * Firestore database used by Surya Travels. The project is on the Spark plan, so this is the "(default)" database.
 */
const rawDatabaseId = (process.env.FIRESTORE_DATABASE_ID ?? "").trim();
/** Accepts "(default)", "default" or empty for the project's default database. */
export const DATABASE_ID = !rawDatabaseId || rawDatabaseId.toLowerCase() === "default" ? "(default)" : rawDatabaseId;
export const REGION = "asia-south1";

if (!getApps().length) {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (raw) {
    const parsed = JSON.parse(raw) as ServiceAccount & { private_key?: string };
    if (typeof parsed.private_key === "string") {
      parsed.private_key = parsed.private_key.replace(/\\n/g, "\n");
    }
    initializeApp({ credential: cert(parsed) });
  } else {
    initializeApp();
  }
}

let _db: Firestore | null = null;
export function db(): Firestore {
  if (!_db) {
    if (supabaseEnabled() && process.env.USE_FIRESTORE !== "true") {
      console.log("[db] Using Supabase Postgres backend (app_documents)");
      _db = createSupabaseFirestore();
    } else {
      _db = getFirestore(DATABASE_ID);
      _db.settings({ ignoreUndefinedProperties: true });
    }
  }
  return _db;
}

/**
 * A transaction on records that no other transaction touches, named by `key`. On Supabase it waits only for others
 * with the same key, not for every booking and background job on the server; signing in must never stand in that line.
 */
export function runTransactionOn<T>(key: string, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  const d = db() as Firestore & { runTransactionOn?: (key: string, fn: (tx: Transaction) => Promise<T>) => Promise<T> };
  return d.runTransactionOn ? d.runTransactionOn(key, fn) : d.runTransaction(fn);
}

export const adminAuth = () => getAuth();

/** Custom-claim key for Surya Travels admin roles (namespaced: the Auth pool is shared). */
export const ROLE_CLAIM = "stRole";

/** Custom-claim key marking a customer blocked on Surya Travels only. */
export const BLOCK_CLAIM = "stBlocked";
