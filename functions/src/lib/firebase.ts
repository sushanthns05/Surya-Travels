import { initializeApp, getApps, cert, type ServiceAccount } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

/**
 * Surya Travels stores its data in a dedicated named Firestore database so it never touches
 * other applications that share the same Firebase project.
 */
export const DATABASE_ID = process.env.FIRESTORE_DATABASE_ID || "suryatravels";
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
    _db = getFirestore(DATABASE_ID);
    _db.settings({ ignoreUndefinedProperties: true });
  }
  return _db;
}

export const adminAuth = () => getAuth();

/** Custom-claim key for Surya Travels admin roles (namespaced: the Auth pool is shared). */
export const ROLE_CLAIM = "stRole";

/** Custom-claim key marking a customer blocked on Surya Travels only. */
export const BLOCK_CLAIM = "stBlocked";
