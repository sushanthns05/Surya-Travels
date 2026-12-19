import { db } from "./firebase";
import {
  DEFAULT_CANCELLATION_RULES,
  DEFAULT_FEE_SETTINGS,
  DEFAULT_SMART_FARE_RULES,
  type SmartFareRules,
  type CancellationRules,
  type FeeSettings,
} from "../shared";

export interface ServerSettings {
  fees: FeeSettings;
  cancellation: CancellationRules;
  smartFare: SmartFareRules;
}

let cache: { at: number; value: ServerSettings } | null = null;

/** Operational settings stored in appSettings/operations (admin-editable), with safe defaults. */
export async function getSettings(): Promise<ServerSettings> {
  if (cache && Date.now() - cache.at < 30_000) return cache.value;
  const snap = await db().collection("appSettings").doc("operations").get();
  const d = (snap.data() ?? {}) as Partial<ServerSettings>;
  const value: ServerSettings = {
    fees: { ...DEFAULT_FEE_SETTINGS, ...(d.fees ?? {}) },
    cancellation: { ...DEFAULT_CANCELLATION_RULES, ...(d.cancellation ?? {}) },
    smartFare: { ...DEFAULT_SMART_FARE_RULES, ...(d.smartFare ?? {}) },
  };
  cache = { at: Date.now(), value };
  return value;
}

export function clearSettingsCache(): void {
  cache = null;
}

export type PaymentMode = "demo" | "razorpay";

export function paymentMode(): PaymentMode {
  return process.env.PAYMENT_MODE === "razorpay" ? "razorpay" : "demo";
}

export function demoPaymentsEnabled(): boolean {
  return paymentMode() === "demo" && process.env.DEMO_PAYMENTS_ENABLED !== "false";
}
