import { db } from "./firebase";
import {
  DEFAULT_BOOKING_SETTINGS,
  type BookingSettings,
  DEFAULT_CANCELLATION_RULES,
  DEFAULT_FEE_SETTINGS,
  DEFAULT_SMART_FARE_RULES,
  type SmartFareRules,
  type CancellationRules,
  type FeeSettings,
  type TatkalSettings,
  mergeTatkalSettings,
  mergeQuotaSettings,
  type QuotaSettings,
  type ConcessionSettings,
  DEFAULT_CONCESSIONS,
} from "../shared";

export interface ServerSettings {
  fees: FeeSettings;
  cancellation: CancellationRules;
  smartFare: SmartFareRules;
  tatkal: TatkalSettings;
  booking: BookingSettings;
  quotas: QuotaSettings;
  /** Percent off the fare of passengers who qualify (trains). */
  concessions: ConcessionSettings;
}

let cache: { at: number; value: ServerSettings } | null = null;

/** Operational settings stored in appSettings/operations (admin-editable), with safe defaults. */
export async function getSettings(): Promise<ServerSettings> {
  if (cache && Date.now() - cache.at < 300_000) return cache.value;
  try {
    const [snap, tk, qs] = await Promise.all(["operations", "tatkal", "quotas"].map((id) => db().collection("appSettings").doc(id).get()));
    const d = (snap!.data() ?? {}) as Partial<ServerSettings>;
    const value: ServerSettings = {
      fees: { ...DEFAULT_FEE_SETTINGS, ...(d.fees ?? {}) },
      cancellation: { ...DEFAULT_CANCELLATION_RULES, ...(d.cancellation ?? {}) },
      smartFare: { ...DEFAULT_SMART_FARE_RULES, ...(d.smartFare ?? {}) },
      tatkal: mergeTatkalSettings(tk!.data() as Parameters<typeof mergeTatkalSettings>[0]),
      booking: { ...DEFAULT_BOOKING_SETTINGS, ...(d.booking ?? {}) },
      quotas: mergeQuotaSettings(qs!.data() as Parameters<typeof mergeQuotaSettings>[0]),
      concessions: { ...DEFAULT_CONCESSIONS, ...(d.concessions ?? {}) },
    };
    cache = { at: Date.now(), value };
    return value;
  } catch (err) {
    console.warn("[settings] Firestore unavailable, returning cached/default settings:", err instanceof Error ? err.message : String(err));
    if (cache) return cache.value;
    return {
      fees: { ...DEFAULT_FEE_SETTINGS },
      cancellation: { ...DEFAULT_CANCELLATION_RULES },
      smartFare: { ...DEFAULT_SMART_FARE_RULES },
      tatkal: mergeTatkalSettings(undefined),
      booking: { ...DEFAULT_BOOKING_SETTINGS },
      quotas: mergeQuotaSettings(undefined),
      concessions: { ...DEFAULT_CONCESSIONS },
    };
  }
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

/** The last settings loaded (defaults before the first load), for code that cannot wait. */
export function cachedSettings(): ServerSettings {
  return (
    cache?.value ?? {
      fees: { ...DEFAULT_FEE_SETTINGS },
      cancellation: { ...DEFAULT_CANCELLATION_RULES },
      smartFare: { ...DEFAULT_SMART_FARE_RULES },
      tatkal: mergeTatkalSettings(undefined),
      booking: { ...DEFAULT_BOOKING_SETTINGS },
      quotas: mergeQuotaSettings(undefined),
      concessions: { ...DEFAULT_CONCESSIONS },
    }
  );
}
