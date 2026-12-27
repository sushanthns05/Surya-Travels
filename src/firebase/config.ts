import { initializeApp } from "firebase/app";
import { browserPopupRedirectResolver, browserSessionPersistence, connectAuthEmulator, inMemoryPersistence, initializeAuth } from "firebase/auth";
import { Capacitor } from "@capacitor/core";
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

// A sign-in lasts only while Surya Travels is open: on the website it is kept for this tab or app window (closing it
// signs out), in the Capacitor app only in memory. The PIN or fingerprint signs back in (app/quickSignIn.ts). The app's
// WebView cannot use the popup/redirect resolver, which can stall initialisation on iOS, so it is left out there.
export const auth = Capacitor.isNativePlatform()
  ? initializeAuth(app, { persistence: inMemoryPersistence })
  : initializeAuth(app, { persistence: browserSessionPersistence, popupRedirectResolver: browserPopupRedirectResolver });
// The website no longer talks to Firestore directly: all data goes through the API (see services/store.ts).
export const functions = getFunctions(app, FUNCTIONS_REGION);

if (USE_EMULATORS) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFunctionsEmulator(functions, "127.0.0.1", 5001);
}
