import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";
import "./index.css";
import { AuthProvider } from "@/contexts/AuthContext";
import { router } from "@/app/router";
import { initNativeShell, isNativeApp } from "@/native/platform";
import { loadCustomStations } from "@/services/stations";

void initNativeShell();
// Stations added by Surya admins, on top of the built-in list.
void loadCustomStations();

// Installable PWA (website only): the Capacitor app already ships its files locally and needs no service worker.
if (import.meta.env.PROD && !isNativeApp() && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  </StrictMode>,
);
