/** Made-up supplier answers for tests only, in the shape of the Duffel v2 documentation. Never used by the app. */
export const duffelOffer = (o: { id?: string; amount?: string; currency?: string; expires?: number; live?: boolean; departing?: string; arriving?: string; from?: string; to?: string; flight?: string; docs?: boolean; refund?: boolean; passengers?: any[]; services?: any[] } = {}) => ({
  id: o.id ?? "off_test1",
  live_mode: o.live ?? false,
  expires_at: new Date(o.expires ?? Date.now() + 30 * 60_000).toISOString(),
  owner: { iata_code: "ZZ", name: "Test Air", logo_symbol_url: "https://assets.duffel.com/zz.svg" },
  total_amount: o.amount ?? "100.00", total_currency: o.currency ?? "USD", base_amount: "80.00", base_currency: o.currency ?? "USD", tax_amount: "20.00", tax_currency: o.currency ?? "USD",
  conditions: { refund_before_departure: o.refund === undefined ? null : { allowed: o.refund, penalty_amount: "25.00", penalty_currency: "USD" }, change_before_departure: { allowed: false, penalty_amount: null, penalty_currency: null } },
  payment_requirements: { requires_instant_payment: true },
  passenger_identity_documents_required: o.docs ?? false, supported_passenger_identity_document_types: o.docs ? ["passport"] : [],
  passengers: o.passengers ?? [{ id: "pas_1", type: "adult", age: null }],
  available_services: o.services ?? [],
  slices: [{
    id: "sli_1", origin: { iata_code: o.from ?? "BLR", name: "Kempegowda", city_name: "Bengaluru", iata_country_code: "IN" }, destination: { iata_code: o.to ?? "DXB", name: "Dubai", city_name: "Dubai", iata_country_code: "AE" }, duration: "PT4H", fare_brand_name: "Basic",
    segments: [{
      id: "seg_1", origin: { iata_code: o.from ?? "BLR", name: "Kempegowda", city_name: "Bengaluru", iata_country_code: "IN", time_zone: "Asia/Kolkata" }, destination: { iata_code: o.to ?? "DXB", name: "Dubai", city_name: "Dubai", iata_country_code: "AE", time_zone: "Asia/Dubai" },
      origin_terminal: "2", destination_terminal: null, departing_at: o.departing ?? "2027-03-10T10:00:00", arriving_at: o.arriving ?? "2027-03-10T12:30:00", duration: "PT4H",
      marketing_carrier: { iata_code: "ZZ", name: "Test Air" }, operating_carrier: { iata_code: "ZZ", name: "Test Air" }, marketing_carrier_flight_number: o.flight ?? "0123", aircraft: { name: "Airbus A320" },
      passengers: [{ cabin_class: "economy", baggages: [{ type: "checked", quantity: 1 }, { type: "carry_on", quantity: 1 }] }],
    }],
  }],
});
