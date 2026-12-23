/**
 * Writes functions/src/flights/data/reference.json, the airport and airline list shipped with the app.
 * Run after `npm --prefix functions run build`:
 *   node scripts/build-flight-reference.mjs            downloads the current public data
 *   node scripts/build-flight-reference.mjs <folder>   uses airports.csv, countries.csv and airlines.csv from a folder
 */
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const require = createRequire(new URL("../functions/package.json", import.meta.url));
const b = require("./lib/flights/reference/build.js");
const tz = require("@photostructure/tz-lookup");
const dir = process.argv[2];
const get = async (file, url) => (dir ? readFileSync(join(dir, file), "utf8") : (await fetch(url, { headers: { Accept: "text/csv", "User-Agent": "flight-reference-import/1.0" } })).text());
const [airports, countries, airlines] = await Promise.all([get("airports.csv", b.AIRPORTS_URL), get("countries.csv", b.COUNTRIES_URL), get("airlines.csv", b.AIRLINES_URL)]);
const out = { builtAt: Date.now(), airports: b.buildAirports(airports, tz), countries: b.buildCountries(countries), airlines: b.buildAirlines(airlines) };
if (out.airports.length < 3000 || out.airlines.length < 400) throw new Error(`Too few rows: ${out.airports.length} airports, ${out.airlines.length} airlines`);
writeFileSync(new URL("../functions/src/flights/data/reference.json", import.meta.url), JSON.stringify(out));
console.log(`${out.airports.length} airports, ${out.airlines.length} airlines, ${Object.keys(out.countries).length} countries`);
