import { initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, indexedDBLocalPersistence, initializeAuth } from "firebase/auth";
import { Capacitor } from "@capacitor/core";
import { getFirestore, connectFirestoreEmulator, initializeFirestore } from "firebase/firestore";
import { getFunctions, connectFunctionsEmulator } from "firebase/functions";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";

const env = import.meta.env;

export const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.VITE_FIREBASE_APP_ID,
};

const rawDbId = String(env.VITE_FIRESTORE_DATABASE_ID ?? "").trim();
export const DATABASE_ID: string = !rawDbId || rawDbId.toLowerCase() === "default" ? "(default)" : rawDbId;
export const FUNCTIONS_REGION: string = env.VITE_FUNCTIONS_REGION || "asia-south1";
export const USE_EMULATORS = env.VITE_USE_EMULATORS === "true";

export const app = initializeApp(firebaseConfig);

if (env.VITE_APPCHECK_SITE_KEY && !USE_EMULATORS) {
  initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(env.VITE_APPCHECK_SITE_KEY), isTokenAutoRefreshEnabled: true });
}

// Inside the Capacitor app (Android/iOS WebView) the default getAuth() popup/redirect resolver is not usable and can
// stall initialisation on iOS, so use plain IndexedDB persistence there. Email/password sign-in works the same.
export const auth = Capacitor.isNativePlatform() ? initializeAuth(app, { persistence: indexedDBLocalPersistence }) : getAuth(app);
initializeFirestore(app, { ignoreUndefinedProperties: true }, DATABASE_ID);
export const db = getFirestore(app, DATABASE_ID);
export const functions = getFunctions(app, FUNCTIONS_REGION);

if (USE_EMULATORS) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
  connectFunctionsEmulator(functions, "127.0.0.1", 5001);
}
