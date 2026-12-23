/**
 * Turns the public datasets into the compact form the app keeps. Used by the import in Admin and by
 * scripts/build-flight-reference.mjs, which writes the copy shipped with the app.
 *   Airports and countries: OurAirports (public domain), https://ourairports.com/data/
 *   Airlines: Wikidata (CC0), https://www.wikidata.org
 */
export type AirportRow = [iata: string, icao: string, name: string, city: string, cc: string, lat: number, lon: number, elevationFt: number | null, tz: string, size: 0 | 1 | 2, otherNames?: string];
export type AirlineRow = [iata: string, icao: string, name: string, cc: string];

export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n") {
      rows.push([...row, cell.replace(/\r$/, "")]);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  const head = rows.shift() ?? [];
  return rows.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]!])));
}

/** Names people type that the dataset does not list. */
const ALSO: Record<string, string> = { GOX: "Goa, Manohar International Airport", MXP: "Milan, Malpensa", IXE: "Mangalore", IXG: "Belagavi", KUL: "Kuala Lumpur" };
/** Airports with an IATA code that have scheduled flights, or are large or medium-sized. */
export function buildAirports(csv: string, tzOf: (lat: number, lon: number) => string): AirportRow[] {
  const size: Record<string, 0 | 1 | 2> = { large_airport: 0, medium_airport: 1, small_airport: 2, seaplane_base: 2 };
  const seen = new Map<string, AirportRow>();
  for (const r of parseCsv(csv)) {
    const iata = (r.iata_code ?? "").trim().toUpperCase();
    const s = size[r.type ?? ""];
    if (!/^[A-Z]{3}$/.test(iata) || s === undefined || (r.scheduled_service !== "yes" && s === 2)) continue;
    const lat = Number(r.latitude_deg);
    const lon = Number(r.longitude_deg);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const icao = [r.icao_code, r.gps_code, r.ident].find((x) => /^[A-Z][A-Z0-9]{3}$/.test(x ?? "")) ?? "";
    const row: AirportRow = [iata, icao, r.name!.trim(), (r.municipality || r.name!).trim(), r.iso_country!, +lat.toFixed(5), +lon.toFixed(5), r.elevation_ft ? Number(r.elevation_ft) : null, tzOf(lat, lon), s];
    const other = [r.keywords?.trim(), ALSO[iata]].filter(Boolean).join(", ");
    if (other) row.push(other);
    const old = seen.get(iata);
    if (!old || s < old[9]) seen.set(iata, row);
  }
  return [...seen.values()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

export function buildCountries(csv: string): Record<string, string> {
  return Object.fromEntries(parseCsv(csv).filter((r) => /^[A-Z]{2}$/.test(r.code ?? "")).map((r) => [r.code!, r.name!]));
}

/** Sister brands and past airlines share some IATA codes, so the main holder of these codes is named here. */
const HOLDER: AirlineRow[] = [
  ["AI", "AIC", "Air India", "IN"], ["IX", "AXB", "Air India Express", "IN"], ["6E", "IGO", "IndiGo", "IN"], ["QP", "AKJ", "Akasa Air", "IN"],
  ["SG", "SEJ", "SpiceJet", "IN"], ["9I", "LLR", "Alliance Air", "IN"], ["EK", "UAE", "Emirates", "AE"], ["QR", "QTR", "Qatar Airways", "QA"],
  ["SQ", "SIA", "Singapore Airlines", "SG"], ["EY", "ETD", "Etihad Airways", "AE"], ["LH", "DLH", "Lufthansa", "DE"], ["BA", "BAW", "British Airways", "GB"],
  ["AK", "AXM", "AirAsia", "MY"], ["MH", "MAS", "Malaysia Airlines", "MY"], ["TG", "THA", "Thai Airways", "TH"], ["TK", "THY", "Turkish Airlines", "TR"],
  ["CX", "CPA", "Cathay Pacific", "HK"], ["JL", "JAL", "Japan Airlines", "JP"], ["NH", "ANA", "All Nippon Airways", "JP"], ["UA", "UAL", "United Airlines", "US"],
  ["AA", "AAL", "American Airlines", "US"], ["AF", "AFR", "Air France", "FR"], ["KL", "KLM", "KLM Royal Dutch Airlines", "NL"],
];
export function buildAirlines(csv: string): AirlineRow[] {
  const best = new Map<string, { row: AirlineRow; rank: number }>();
  for (const r of parseCsv(csv)) {
    const iata = (r.iata ?? "").trim().toUpperCase();
    const icao = /^[A-Z]{3}$/.test(r.icao ?? "") ? r.icao! : "";
    if (!/^[A-Z0-9]{2}$/.test(iata) || !r.airlineLabel || /^Q\d+$/.test(r.airlineLabel)) continue;
    const rank = (r.ended ? 0 : 4) + (icao ? 2 : 0) + (r.cc ? 1 : 0);
    const old = best.get(iata);
    // Equal rank: the lower Wikidata number, which is the longer-established entry.
    if (!old || rank > old.rank) best.set(iata, { row: [iata, icao, r.airlineLabel, r.cc ?? ""], rank });
  }
  for (const row of HOLDER) best.set(row[0], { row, rank: 9 });
  return [...best.values()].filter((b) => b.rank >= 4).map((b) => b.row).sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

export const AIRPORTS_URL = "https://davidmegginson.github.io/ourairports-data/airports.csv";
export const COUNTRIES_URL = "https://davidmegginson.github.io/ourairports-data/countries.csv";
export const AIRLINES_URL =
  "https://query.wikidata.org/sparql?query=" +
  encodeURIComponent(
    'SELECT ?airline ?airlineLabel ?iata ?icao ?cc ?ended WHERE { ?airline wdt:P229 ?iata ; wdt:P31/wdt:P279* wd:Q46970 . OPTIONAL { ?airline wdt:P230 ?icao } OPTIONAL { ?airline wdt:P17/wdt:P297 ?cc } OPTIONAL { ?airline wdt:P576 ?ended } SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }',
  );
