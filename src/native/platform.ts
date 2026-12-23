/*
 * Thin bridge between the web app and the Capacitor native shell (Android / iOS).
 * Everything here is a no-op or falls back to the normal browser API on the website, so pages can call it
 * unconditionally. Native plugins are imported lazily so the website bundle does not grow.
 */
import { Capacitor } from "@capacitor/core";

/** Public website origin. Links that leave the app (share links, QR codes) must point here, not at the WebView origin. */
export const PUBLIC_WEB_ORIGIN = "https://suryatravels.web.app";

/** true inside the Android/iOS app, false on the website (including the installed PWA). */
export const isNativeApp = (): boolean => Capacitor.isNativePlatform();

/** Absolute URL for a path that others will open (share links). Uses the public site inside the native app. */
export function publicUrl(path: string): string {
  const origin = isNativeApp() ? PUBLIC_WEB_ORIGIN : window.location.origin;
  return `${origin}${path.startsWith("/") ? path : `/${path}`}`;
}

/** One-time native setup: status bar colours, Android back button, splash screen. Safe to call on the web. */
export async function initNativeShell(): Promise<void> {
  if (!isNativeApp()) return;
  document.documentElement.classList.add("native-app");
  const [{ App }, { StatusBar, Style }, { SplashScreen }] = await Promise.all([
    import("@capacitor/app"),
    import("@capacitor/status-bar"),
    import("@capacitor/splash-screen"),
  ]);
  try {
    await StatusBar.setStyle({ style: Style.Dark }); // light icons on the navy header
    if (Capacitor.getPlatform() === "android") await StatusBar.setBackgroundColor({ color: "#142B4A" });
  } catch {
    // Status bar styling is cosmetic.
  }
  // Android hardware/gesture back: go back in the SPA history, exit the app from the first screen.
  await App.addListener("backButton", ({ canGoBack }) => {
    if (canGoBack && window.history.length > 1) window.history.back();
    else void App.exitApp();
  });
  await SplashScreen.hide().catch(() => undefined);
}

/**
 * Save a generated file. Website: normal browser download. Native app: write it to the app cache and open the
 * system share sheet (Save to Files / Drive / WhatsApp / a PDF viewer), because WebView downloads of blob URLs
 * are silently ignored on Android and iOS.
 */
export async function saveGeneratedFile(file: {
  filename: string;
  mimeType: string;
  /** File contents as base64; only computed inside the native app. */
  base64: () => string;
  browserSave: () => void;
}): Promise<void> {
  if (!isNativeApp()) {
    file.browserSave();
    return;
  }
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([import("@capacitor/filesystem"), import("@capacitor/share")]);
  const written = await Filesystem.writeFile({ path: file.filename, data: file.base64(), directory: Directory.Cache, recursive: true });
  try {
    await Share.share({ title: file.filename, files: [written.uri], dialogTitle: "Save or share your ticket" });
  } catch (e) {
    // Closing the share sheet without choosing a target rejects with "Share canceled" — not an error.
    if (!(e instanceof Error && /cancel/i.test(e.message))) throw e;
  }
}

export interface LocationFix {
  latitude: number;
  longitude: number;
  accuracy: number;
  speed: number | null;
  heading: number | null;
  /** Metres above sea level, on devices that measure it. */
  altitude?: number | null;
}

/**
 * Start a high-accuracy location watch. Returns a function that stops it.
 * Native app: Capacitor Geolocation (asks for the Android/iOS location permission). Website: navigator.geolocation.
 */
export async function watchLocation(
  onFix: (fix: LocationFix) => void,
  onError: (message: string, permissionDenied: boolean) => void,
): Promise<() => void> {
  const opts = { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 };
  if (isNativeApp()) {
    const { Geolocation } = await import("@capacitor/geolocation");
    try {
      const perm = await Geolocation.requestPermissions({ permissions: ["location"] });
      if (perm.location === "denied") {
        onError("Location permission denied. Allow location for Surya Travels in system settings.", true);
        return () => undefined;
      }
    } catch (e) {
      onError(e instanceof Error ? e.message : "Location services are turned off.", true);
      return () => undefined;
    }
    const id = await Geolocation.watchPosition(opts, (pos, err) => {
      if (err || !pos) {
        onError(err?.message || "Could not read GPS position.", /denied|permission/i.test(String(err?.message)));
        return;
      }
      onFix({
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
        speed: pos.coords.speed ?? null,
        heading: pos.coords.heading ?? null,
        altitude: pos.coords.altitude ?? null,
      });
    });
    return () => void Geolocation.clearWatch({ id });
  }

  if (!("geolocation" in navigator)) {
    onError("Geolocation is not supported on this device/browser.", false);
    return () => undefined;
  }
  const id = navigator.geolocation.watchPosition(
    (pos) =>
      onFix({
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
        speed: pos.coords.speed,
        heading: pos.coords.heading,
        altitude: pos.coords.altitude,
      }),
    (err) => onError(err.message || "Location permission denied.", err.code === err.PERMISSION_DENIED),
    opts,
  );
  return () => navigator.geolocation.clearWatch(id);
}
