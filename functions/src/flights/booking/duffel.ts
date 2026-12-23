/** Duffel Flights API v2: https://duffel.com/docs/api */
import { logger } from "firebase-functions";
import type { FlightOffer, FlightSearch, OfferCarrier, OfferCondition, OfferPoint, OfferSegment, PaxType, Price } from "../../shared/flights";
import { airport } from "../reference/service";
import { duffelToken } from "../settings";
import { localToEpoch } from "../time";
import { countError, spend } from "../usage";
import { ProviderError, type Cancellation, type FlightBookingProvider, type OrderRequest, type ProviderOrder } from "./provider";

const API = "https://api.duffel.com/air";
type J = Record<string, any>;

async function call(op: string, method: "GET" | "POST", path: string, body?: unknown, timeoutMs = 45_000): Promise<any> {
  const t = duffelToken();
  if (!t) throw new ProviderError("The flight booking provider is not configured yet.", "not_configured", false);
  await spend("duffel", op, 0);
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${t.token}`, "Duffel-Version": "v2", Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify({ data: body }) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    await countError("duffel");
    throw new ProviderError("The airline system did not answer. Please try again.", "no_answer", method === "POST");
  }
  const json = (await res.json().catch(() => null)) as J | null;
  // 202, 500 and 502 can mean that the airline did it anyway (Duffel's error guide). 503 means it did not.
  if (res.ok && res.status !== 202 && json?.data) return json;
  await countError("duffel");
  const e = json?.errors?.[0] as J | undefined;
  const requestId = (json?.meta?.request_id as string | undefined) ?? res.headers.get("x-request-id");
  // Titles and codes only: messages can repeat what a passenger typed.
  logger.warn("Duffel request failed", { op, status: res.status, code: e?.code, title: e?.title, requestId });
  const uncertain = method === "POST" && (res.ok || (res.status >= 500 && res.status !== 503) || e?.code === "order_creation_already_attempted" || e?.code === "duplicate_booking");
  throw new ProviderError(TEXT[e?.code as string] ?? (res.status === 429 ? "The airline system is busy. Please try again in a minute." : "The airline system could not complete this request."), String(e?.code ?? `http_${res.status}`), uncertain, requestId);
}
const TEXT: Record<string, string> = {
  offer_no_longer_available: "This fare is no longer available. Please search again.",
  offer_expired: "This fare has expired. Please search again.",
  offer_request_already_booked: "This fare has already been booked. Please search again.",
  price_changed: "The airline has changed this fare. Please search again.",
  not_found: "This fare is no longer available. Please search again.",
  invalid_passenger_name: "The airline did not accept a passenger name.",
  duplicate_passenger_names: "The airline does not accept two passengers with the same name.",
  invalid_phone_number: "The airline did not accept the mobile number.",
  ancillary_service_not_available: "An extra you chose is no longer available.",
};

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : null);
/** "P1DT2H26M" → minutes. */
export function isoMinutes(d: string | null | undefined): number | null {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:[\d.]+S)?)?$/.exec(d ?? "");
  return m ? Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : null;
}
const https = (u: unknown) => (typeof u === "string" && u.startsWith("https://") ? u : null);
const carrier = (c: J | null | undefined): OfferCarrier => ({ iata: c?.iata_code ?? null, name: c?.name ?? "", logo: https(c?.logo_symbol_url) });
const point = (p: J, terminal: string | null = null): OfferPoint => ({ iata: p.iata_code, name: p.name ?? p.iata_code, city: p.city_name ?? p.city?.name ?? airport(p.iata_code)?.city ?? p.name, countryCode: p.iata_country_code ?? airport(p.iata_code)?.countryCode ?? null, terminal });
const price = (amount: unknown, currency: unknown): Price | null => (amount != null && currency ? { amount: String(amount), currency: String(currency) } : null);
const condition = (c: J | null | undefined): OfferCondition => ({ allowed: c ? Boolean(c.allowed) : null, penalty: c ? price(c.penalty_amount, c.penalty_currency) : null });
const paxType = (p: J): PaxType => (/infant/.test(p.type ?? "") || (p.age != null && p.age < 2) ? "infant" : p.type === "child" || (p.age != null && p.age < 12) ? "child" : "adult");

function segment(s: J): OfferSegment {
  const pax = (s.passengers ?? [])[0] as J | undefined;
  const bags = (type: string) => (pax?.baggages ? (pax.baggages as J[]).filter((b) => b.type === type).reduce((n, b) => n + Number(b.quantity ?? 0), 0) : null);
  const zone = (p: J) => p.time_zone ?? airport(p.iata_code)?.timeZone ?? "UTC";
  const departEpoch = localToEpoch(s.departing_at, zone(s.origin));
  const arriveEpoch = localToEpoch(s.arriving_at, zone(s.destination));
  return {
    id: s.id,
    from: point(s.origin, s.origin_terminal ?? null),
    to: point(s.destination, s.destination_terminal ?? null),
    departLocal: String(s.departing_at).slice(0, 16),
    arriveLocal: String(s.arriving_at).slice(0, 16),
    departEpoch,
    arriveEpoch,
    durationMin: isoMinutes(s.duration) ?? Math.round((arriveEpoch - departEpoch) / 60_000),
    marketing: carrier(s.marketing_carrier),
    operating: carrier(s.operating_carrier),
    flightNumber: `${s.marketing_carrier?.iata_code ?? ""}${s.marketing_carrier_flight_number ?? ""}`,
    aircraft: s.aircraft?.name ?? null,
    cabin: pax?.cabin_class ?? null,
    checkedBags: bags("checked"),
    cabinBags: bags("carry_on"),
  };
}
export function mapOffer(o: J): FlightOffer {
  const req = (o.payment_requirements ?? {}) as J;
  return {
    id: o.id,
    provider: "duffel",
    live: o.live_mode === true,
    expiresAt: ms(o.expires_at) ?? 0,
    owner: carrier(o.owner),
    slices: (o.slices as J[]).map((s) => {
      const segments = (s.segments as J[]).map(segment);
      return { id: s.id, from: point(s.origin), to: point(s.destination), durationMin: isoMinutes(s.duration) ?? Math.round((segments[segments.length - 1]!.arriveEpoch - segments[0]!.departEpoch) / 60_000), fareBrand: s.fare_brand_name ?? null, segments };
    }),
    total: price(o.total_amount, o.total_currency)!,
    base: price(o.base_amount, o.base_currency),
    tax: price(o.tax_amount, o.tax_currency),
    inr: null,
    refund: condition(o.conditions?.refund_before_departure),
    change: condition(o.conditions?.change_before_departure),
    requiresInstantPayment: req.requires_instant_payment !== false,
    documentsRequired: o.passenger_identity_documents_required === true,
    documentTypes: o.supported_passenger_identity_document_types ?? [],
    passengers: (o.passengers as J[]).map((p) => ({ id: p.id, type: paxType(p), age: p.age ?? null })),
    services: ((o.available_services ?? []) as J[])
      .filter((s) => s.type === "baggage")
      .map((s) => ({ id: s.id, type: s.type, label: `${s.metadata?.type === "carry_on" ? "Cabin bag" : "Checked bag"}${s.metadata?.maximum_weight_kg ? `, up to ${s.metadata.maximum_weight_kg} kg` : ""}`, price: price(s.total_amount, s.total_currency)!, pricePaise: null, maxQuantity: Number(s.maximum_quantity ?? 1), passengerIds: s.passenger_ids ?? [], segmentIds: s.segment_ids ?? [] })),
  };
}
export function mapOrder(o: J): ProviderOrder {
  return {
    id: o.id,
    live: o.live_mode === true,
    bookingReference: o.booking_reference || null,
    cancelledAt: ms(o.cancelled_at),
    metadata: (o.metadata ?? {}) as Record<string, string>,
    tickets: ((o.documents ?? []) as J[]).filter((d) => d.type === "electronic_ticket" && d.unique_identifier).map((d) => ({ number: String(d.unique_identifier), passengerIds: d.passenger_ids ?? [] })),
    passengers: ((o.passengers ?? []) as J[]).map((p) => ({ id: p.id, givenName: p.given_name, familyName: p.family_name })),
    total: price(o.total_amount, o.total_currency)!,
    scheduleChange: ((o.airline_initiated_changes ?? []) as J[]).some((c) => !c.action_taken),
    slices: ((o.slices ?? []) as J[]).map((s) => ({ from: s.origin?.iata_code, to: s.destination?.iata_code, segments: ((s.segments ?? []) as J[]).map((g) => ({ carrier: g.marketing_carrier?.iata_code ?? null, flightNumber: `${g.marketing_carrier?.iata_code ?? ""}${g.marketing_carrier_flight_number ?? ""}`, departLocal: String(g.departing_at).slice(0, 16), arriveLocal: String(g.arriving_at).slice(0, 16) })) })),
  };
}
const mapCancellation = (c: J): Cancellation => ({ id: c.id, orderId: c.order_id, refund: price(c.refund_amount, c.refund_currency), expiresAt: ms(c.expires_at), confirmedAt: ms(c.confirmed_at) });

export function duffel(): FlightBookingProvider | null {
  const t = duffelToken();
  if (!t) return null;
  return {
    id: "duffel",
    live: t.live,
    async search(q: FlightSearch) {
      const passengers = [...Array.from({ length: q.adults }, () => ({ type: "adult" })), ...q.childAges.map((age) => ({ age })), ...Array.from({ length: q.infants }, () => ({ type: "infant_without_seat" }))];
      const r = await call("search", "POST", "/offer_requests?return_offers=true&supplier_timeout=20000", {
        slices: q.slices.map((s) => ({ origin: s.from, destination: s.to, departure_date: s.date })),
        passengers,
        cabin_class: q.cabin,
        max_connections: q.maxStops ?? 1,
      });
      return ((r.data.offers ?? []) as J[]).map(mapOffer);
    },
    getOffer: async (id) => mapOffer((await call("offer", "GET", `/offers/${encodeURIComponent(id)}?return_available_services=true`)).data),
    async createOrder(r: OrderRequest) {
      const body = {
        type: "instant",
        selected_offers: [r.offerId],
        payments: [{ type: "balance", amount: r.total.amount, currency: r.total.currency }],
        ...(r.services.length ? { services: r.services } : {}),
        metadata: r.metadata,
        passengers: r.passengers.map((p) => ({
          id: p.id,
          title: p.title,
          given_name: p.givenName,
          family_name: p.familyName,
          gender: p.gender,
          born_on: p.bornOn,
          email: p.email,
          phone_number: p.phone,
          ...(p.infantId ? { infant_passenger_id: p.infantId } : {}),
          ...(p.passport ? { identity_documents: [{ type: "passport", unique_identifier: p.passport.number, issuing_country_code: p.passport.issuingCountry, expires_on: p.passport.expiresOn }] } : {}),
        })),
      };
      // Duffel asks clients to wait at least 130 seconds for an order.
      return mapOrder((await call("order", "POST", "/orders", body, 135_000)).data);
    },
    getOrder: async (id) => mapOrder((await call("order.get", "GET", `/orders/${encodeURIComponent(id)}`)).data),
    async findOrder(bookingId, familyName) {
      let after = "";
      for (let page = 0; page < 5; page++) {
        const r = await call("order.find", "GET", `/orders?limit=100&passenger_name[]=${encodeURIComponent(familyName)}${after ? `&after=${encodeURIComponent(after)}` : ""}`);
        const hit = (r.data as J[]).find((o) => o.metadata?.surya_booking === bookingId);
        if (hit) return mapOrder(hit);
        after = r.meta?.after ?? "";
        if (!after) return null;
      }
      // Not everything was looked at, so "not found" would be a guess.
      throw new ProviderError("Too many orders to search. Check this booking in the Duffel dashboard.", "search_incomplete", true);
    },
    quoteCancellation: async (orderId) => mapCancellation((await call("cancel.quote", "POST", "/order_cancellations", { order_id: orderId })).data),
    confirmCancellation: async (id) => mapCancellation((await call("cancel.confirm", "POST", `/order_cancellations/${encodeURIComponent(id)}/actions/confirm`)).data),
  };
}
