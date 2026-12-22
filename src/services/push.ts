/**
 * Alerts on this device. Website: Firebase Cloud Messaging through the service worker (public/sw.js).
 * Android app: the native notification service, only in builds that contain google-services.json, because asking
 * for a token without it closes the app.
 */
import { Capacitor } from "@capacitor/core";
import { app, USE_EMULATORS } from "@/firebase/config";
import { getLang } from "@/i18n";
import { isNativeApp } from "@/native/platform";
import { customerApi } from "@/services/api";

/** "on" and "off" are the customer's choice on this device; "blocked" was refused in the browser or phone settings. */
export type PushState = "on" | "off" | "blocked" | "unsupported";
const KEY = "surya-push-token";
const saved = () => localStorage.getItem(KEY);

const nativeReady = () => __ANDROID_PUSH__ && Capacitor.getPlatform() === "android";

export async function pushState(): Promise<PushState> {
  if (isNativeApp()) {
    if (!nativeReady()) return "unsupported";
    const { PushNotifications } = await import("@capacitor/push-notifications");
    const { receive } = await PushNotifications.checkPermissions();
    return receive === "denied" ? "blocked" : receive === "granted" && saved() ? "on" : "off";
  }
  if (USE_EMULATORS || !("Notification" in window) || !(await navigator.serviceWorker?.getRegistration())) return "unsupported";
  if (!(await (await import("firebase/messaging")).isSupported())) return "unsupported";
  return Notification.permission === "denied" ? "blocked" : Notification.permission === "granted" && saved() ? "on" : "off";
}

async function webToken(): Promise<string> {
  const { getMessaging, getToken } = await import("firebase/messaging");
  return getToken(getMessaging(app), { serviceWorkerRegistration: await navigator.serviceWorker.ready, vapidKey: import.meta.env.VITE_FIREBASE_VAPID_KEY || undefined });
}

async function androidToken(): Promise<string> {
  const { PushNotifications } = await import("@capacitor/push-notifications");
  await PushNotifications.createChannel({ id: "travel", name: "Travel alerts", description: "Waitlist, chart, delay and cancellation alerts", importance: 4 });
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("timeout")), 20_000);
    const done = (f: () => void) => { window.clearTimeout(timer); f(); };
    void Promise.all([
      PushNotifications.addListener("registration", (t) => done(() => resolve(t.value))),
      PushNotifications.addListener("registrationError", (e) => done(() => reject(new Error(e.error)))),
    ]).then(async (listeners) => {
      window.setTimeout(() => listeners.forEach((l) => void l.remove()), 21_000);
      await PushNotifications.register();
    }).catch(reject);
  });
}

async function save(token: string) {
  await customerApi("savePushToken", { token, platform: isNativeApp() ? "android" : "web", lang: getLang() });
  localStorage.setItem(KEY, token);
}

/** Asks for permission. Call only from a tap: browsers ignore the question otherwise. */
export async function turnPushOn(): Promise<PushState> {
  if (isNativeApp()) {
    if (!nativeReady()) return "unsupported";
    const { PushNotifications } = await import("@capacitor/push-notifications");
    if ((await PushNotifications.requestPermissions()).receive !== "granted") return "blocked";
    await save(await androidToken());
    return "on";
  }
  const answer = await Notification.requestPermission();
  if (answer !== "granted") return answer === "denied" ? "blocked" : "off";
  await save(await webToken());
  return "on";
}

export async function turnPushOff(): Promise<void> {
  const token = saved();
  localStorage.removeItem(KEY);
  if (token) await customerApi("removePushToken", { token }).catch(() => undefined);
}

/** Tokens change now and then, and so does the language: sent again on sign-in and when the language is changed. */
export async function refreshPush(): Promise<void> {
  try {
    if ((await pushState()) === "on") await save(isNativeApp() ? await androidToken() : await webToken());
  } catch {
    // The alerts keep going to the old token until the next visit.
  }
}

/** Opens the ticket when an alert is tapped in the Android app. (On the website the service worker does it.) */
export async function openTappedAlerts(go: (path: string) => void): Promise<void> {
  if (!isNativeApp() || !nativeReady()) return;
  const { PushNotifications } = await import("@capacitor/push-notifications");
  await PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => {
    const url = (notification.data as { url?: string } | undefined)?.url;
    if (url && /^\/(?!\/)/.test(url)) go(url);
  });
}
