import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";
import "./index.css";
import { AuthProvider } from "@/contexts/AuthContext";
import { QuickSignInGate } from "@/components/security/QuickSignInGate";
import { clearOldSessions } from "@/app/quickSignIn";
import { router } from "@/app/router";
import { startUpdates } from "@/app/update";
import { initLang } from "@/i18n";
import { initNativeShell, isNativeApp } from "@/native/platform";
import { openTappedAlerts } from "@/services/push";
import { loadCustomStations } from "@/services/stations";

void initNativeShell();
clearOldSessions();
void openTappedAlerts((path) => void router.navigate(path));
// Stations added by Surya admins, on top of the built-in list.
void loadCustomStations();

// The website keeps one whole version on the device, served by the service worker, and changes to a new one only when the
// customer asks (src/app/update.ts). The Capacitor app ships its files itself and needs no service worker.
if (import.meta.env.PROD) {
  const worker = new Promise<boolean>((done) => {
    if (isNativeApp() || !("serviceWorker" in navigator)) return done(false);
    const register = () => navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(() => done(true), () => done(false));
    if (document.readyState === "complete") void register();
    else window.addEventListener("load", () => void register(), { once: true });
  });
  startUpdates(worker);
}

void initLang().then(() =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <AuthProvider>
        <QuickSignInGate onSignedOut={(why) => void router.navigate("/login", { state: { signedOut: why } })}>
          <RouterProvider router={router} />
        </QuickSignInGate>
      </AuthProvider>
    </StrictMode>,
  ),
);
