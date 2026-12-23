/** What an administrator sets for flights (appSettings/flights), and what the server's environment has set up. */
import { FieldValue } from "firebase-admin/firestore";
import { z } from "zod";
import type { CallContext } from "../lib/context";
import { writeAuditAsync } from "../lib/audit";
import { db } from "../lib/firebase";
import { demoPaymentsEnabled } from "../lib/settings";
import type { FlightConfig } from "../shared/flights";
import { hasSuryaFlights } from "./surya/timetable";
import { vaultReady } from "./vault";

export const env = (k: string) => (process.env[k] ?? "").trim();

export interface FlightSettings {
  /** Customers can pay for flights. Off until an administrator turns it on. */
  salesEnabled: boolean;
  /** Rupees for one unit of each currency, typed in by an administrator. */
  rates: Record<string, { rate: number; setAt: number }>;
  /** Selling stops when a rate is older than this. */
  rateMaxAgeHours: number;
  marginPercent: number;
  serviceFeePaise: number;
}
export const DEFAULT_FLIGHT_SETTINGS: FlightSettings = { salesEnabled: false, rates: {}, rateMaxAgeHours: 72, marginPercent: 0, serviceFeePaise: 0 };

let cache: { at: number; value: FlightSettings } | null = null;
const ref = () => db().collection("appSettings").doc("flights");
export async function flightSettings(fresh = false): Promise<FlightSettings> {
  if (!fresh && cache && Date.now() - cache.at < 60_000) return cache.value;
  const value = { ...DEFAULT_FLIGHT_SETTINGS, ...((await ref().get()).data() as Partial<FlightSettings> | undefined) };
  cache = { at: Date.now(), value };
  return value;
}
export const forgetFlightSettings = () => { cache = null; };

export const flightSettingsSchema = z.object({
  salesEnabled: z.boolean(),
  rates: z.record(z.string().regex(/^[A-Z]{3}$/), z.number().positive().max(100_000)),
  rateMaxAgeHours: z.number().int().min(1).max(168),
  marginPercent: z.number().min(0).max(20),
  serviceFeePaise: z.number().int().min(0).max(1_000_000),
});
export async function updateFlightSettings(ctx: CallContext, i: z.infer<typeof flightSettingsSchema>) {
  const before = await flightSettings(true);
  // Saving the form confirms the rates in it, so each one gets today's time.
  const rates = Object.fromEntries(Object.entries(i.rates).map(([c, rate]) => [c, { rate, setAt: ctx.now }]));
  const after: FlightSettings = { ...i, rates };
  await ref().set({ ...after, updatedAt: FieldValue.serverTimestamp() });
  forgetFlightSettings();
  await writeAuditAsync(ctx, { action: "flight.settings", entityType: "flightSettings", entityId: "flights", before, after });
  return after;
}

export type RateResult = { rate: number; setAt: number | null } | null;
export function rateFor(s: FlightSettings, currency: string, now: number): RateResult {
  if (currency === "INR") return { rate: 1, setAt: null };
  const r = s.rates[currency];
  return r && now - r.setAt <= s.rateMaxAgeHours * 3600_000 ? r : null;
}
/** Rupees for a provider amount, with the margin, rounded up to a whole rupee. */
export const toPaise = (amount: string, rate: number, marginPercent: number) => Math.ceil(+(Number(amount) * rate * (1 + marginPercent / 100)).toFixed(4)) * 100;

// ───────────── provider setup ─────────────
export function duffelToken(): { token: string; live: boolean } | null {
  const token = env("DUFFEL_API_TOKEN");
  if (!token || (env("FLIGHT_BOOKING_PROVIDER") || "duffel").toLowerCase() !== "duffel") return null;
  return { token, live: !token.startsWith("duffel_test_") };
}
export const aeroKey = () => ((env("FLIGHT_TRACKING_PROVIDER") || "flightaware").toLowerCase() === "flightaware" ? env("FLIGHTAWARE_API_KEY") : "");

const NOT_SET = "The flight booking provider is not configured yet.";
export async function flightConfig(ctx: CallContext): Promise<FlightConfig> {
  const d = duffelToken();
  const s = await flightSettings();
  const staff = !!ctx.role;
  // A test token returns Duffel's practice airline, which must never be shown to customers as real flights.
  const outside = !!d && (d.live || demoPaymentsEnabled() || staff);
  const own = await hasSuryaFlights(ctx.now);
  const usable = outside || own;
  const moneyMatches = own || (!!d && d.live === !demoPaymentsEnabled());
  const reason = !usable ? NOT_SET : !s.salesEnabled ? "Flight booking has not opened yet. You can compare flights now." : !vaultReady() ? "Secure passenger storage is not configured yet, so flights cannot be booked." : !moneyMatches ? "Flights cannot be booked while the airline connection is in test mode." : null;
  const setup: FlightConfig["setup"] = [];
  if (staff) {
    // Surya's own flights come first; everything about other airlines is optional.
    if (!own) setup.push({ feature: "Surya Airlines flights", steps: ["Add each flight with its route, days, times, seats and fares in Admin, Aviation, Surya Airlines, and tick Show and sell.", "Before selling: the air operator certificate and route permissions from DGCA, and an airline code from ICAO and IATA."] });
    if (!vaultReady()) setup.push({ feature: "Passenger data", steps: ["Create a key with: node -e \"console.log(require('crypto').randomBytes(32).toString('base64'))\"", "In Render, set FLIGHT_DATA_KEY to it and keep a safe copy. Without the same key, stored passports cannot be read again."] });
    if (!s.salesEnabled) setup.push({ feature: "Sales", steps: ["Turn on flight sales in Admin, Aviation, Settings, when everything above is ready."] });
    const wanted = (env("FLIGHT_BOOKING_PROVIDER") || "duffel").toLowerCase();
    if (wanted === "amadeus") setup.push({ feature: "Flights of other airlines (optional)", steps: ["FLIGHT_BOOKING_PROVIDER is set to amadeus. Amadeus closed its self-service portal on 17 July 2026, so it needs an Enterprise contract and its own connection. Set it to duffel."] });
    else if (!d) setup.push({ feature: "Flights of other airlines (optional)", steps: ["Open a Duffel account and ask support whether a business in India can go live.", "Finish Duffel's business checks and add money to the Duffel balance.", "In Render, set FLIGHT_BOOKING_PROVIDER=duffel and DUFFEL_API_TOKEN to the live token.", "In Duffel, add a webhook to /webhooks/duffel on this server and set DUFFEL_WEBHOOK_SECRET."] });
    else if (!d.live) setup.push({ feature: "Flights of other airlines (optional)", steps: ["The Duffel token is a test token, so only staff see its results. Replace it with the live token to sell."] });
    if (!aeroKey()) setup.push({ feature: "Live tracking of other airlines (optional)", steps: ["Subscribe to FlightAware AeroAPI, Standard plan or higher. The Personal plan does not allow a customer website.", "In Render, set FLIGHT_TRACKING_PROVIDER=flightaware and FLIGHTAWARE_API_KEY."] });
    if (d && !Object.keys(s.rates).length) setup.push({ feature: "Prices in rupees", steps: ["Enter the exchange rate for each currency Duffel charges you in, in Admin, Aviation, Settings."] });
  }
  const token = env("MAPBOX_ACCESS_TOKEN");
  const mapbox = env("MAP_PROVIDER").toLowerCase() === "mapbox" && token.startsWith("pk.");
  return {
    booking: { provider: [own && "Surya Airlines", d && "Duffel"].filter(Boolean).join(", ") || null, ready: usable, canBook: usable && !reason, reason, testMode: !!d && !d.live && outside, onlySurya: own && !outside },
    tracking: { provider: [own && "Surya Airlines", aeroKey() && "FlightAware"].filter(Boolean).join(", ") || null, ready: own || !!aeroKey(), reason: own || aeroKey() ? null : "The flight tracking provider is not configured yet.", onlySurya: own && !aeroKey() },
    // Only a public (pk.) Mapbox token may reach the browser; a secret one is ignored.
    map: { provider: mapbox ? "mapbox" : "openfreemap", style: "https://tiles.openfreemap.org/styles/positron", mapboxToken: mapbox ? token : null },
    setup,
  };
}
