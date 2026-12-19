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

/** "upi": direct UPI to Surya's UPI ID with UTR verification (default). "razorpay": Razorpay checkout. */
export type PaymentMode = "upi" | "razorpay";

export function paymentMode(): PaymentMode {
  return process.env.PAYMENT_MODE === "razorpay" ? "razorpay" : "upi";
}

export function demoPaymentsEnabled(): boolean {
  // Test payments confirm a booking without money, so they exist only on the local Firebase emulators.
  return paymentMode() === "upi" && (!!process.env.FIRESTORE_EMULATOR_HOST || process.env.FUNCTIONS_EMULATOR === "true");
}
