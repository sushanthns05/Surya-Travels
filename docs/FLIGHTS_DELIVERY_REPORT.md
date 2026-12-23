# Flights: delivery report

Written on 23 December 2026. The flight section is built into the existing site and was
published on 23 December 2026. No airline,
tracking or indoor map account exists yet, so no real flight has been searched, booked or tracked.

**Surya Airlines, Surya's own flights, needs no airline account.** Staff enter the timetable, seats and fares in Admin →
Aviation → Surya Airlines, and customers can then search, book and track them. No flight has been invented: until the
first one is entered, customers see "Flight search is not connected yet". Airports, international travel guidance, menus
and admin screens work without keys.

## What must be decided or opened first

| Need | Why | Status |
| --- | --- | --- |
| Surya's routes, times, aircraft, seats and fares | Nothing is sold until they are entered | **Waiting for you** |
| `FLIGHT_DATA_KEY` in Render | Passenger details are stored encrypted; booking stays closed without it | Not set |
| DGCA air operator certificate and route permission; ICAO and IATA codes | Needed by law before Surya Airlines sells or flies | Yours to obtain |
| Duffel live account | International sales. Whether it accepts a business in India is **not answered** on its public pages | Ask Duffel |
| TBO or TripJack contract | Air India, Air India Express, IndiGo, Akasa Air, SpiceJet and Alliance Air are not on Duffel's airline list. Also needs an adapter, written once you choose | Not started |
| FlightAware AeroAPI, Standard plan | Live positions and flight status; from $100 a month | Not opened |
| Razorpay | UPI checked by hand is often slower than the roughly 30 minutes a fare lasts | Advised |
| Mapbox public token | Indoor airport maps, optional | Not opened |
| Tax advice | GST on the flight service fee is **not calculated**. The fee is 0 until you set one | Ask your accountant |

Steps, prices and questions for each supplier: [FLIGHT_ACCOUNTS_TO_OPEN.md](FLIGHT_ACCOUNTS_TO_OPEN.md).
Selling flights worldwide on 25 December is not realistic for Indian domestic routes, and depends on Duffel's answer for
the rest.

## How it works

- **Surya Airlines:** seats are held while the customer pays (30 minutes; up to 48 hours while a UPI payment is being
  checked), then sold with a Surya PNR and a ticket number such as `SURYA-XVRPER-1`. Staff report boarding, take-off,
  landing and delays; booked passengers are told. Cancelling a departure refunds everyone in full.
- **3D:** the tracking page shows a 3D aircraft in Surya's colours that moves only between positions really reported, a
  replay of the reported path, and a 3D airport. The airport is a general drawing and says so. The map's 3D view shows
  the real buildings from OpenStreetMap.
- **Search:** the supplier's current offers, priced in rupees with rates you enter in Admin → Aviation → Settings. A rate
  that is too old stops prices rather than showing a wrong one.
- **Booking:** the offer is read again before checkout and before ordering. After payment the server places one order.
  Only an order returned by the supplier, with its PNR, makes a booking "Confirmed". The e-ticket appears once ticket
  numbers exist.
- **Unclear answers:** the order is looked up, never sent twice. If nothing is found, staff see it under "Needs review".
  They can ask the airline again or refund; they cannot mark it confirmed.
- **Tracking:** one shared answer serves all viewers, within a daily spending limit. Every position shows its source and
  time, and is called live only if measured in the last 3 minutes. Estimated positions are labelled.
- **Passports:** encrypted in the database. Staff and customers see only the last three characters.

## Reference

- Database: [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md). No table has to be created: the new records use the existing
  `app_documents` table.
- API: [API_DOCUMENTATION.md](API_DOCUMENTATION.md), section "Flights".
- Security: [SECURITY.md](SECURITY.md). Suppliers: [PROVIDER_INTEGRATION.md](PROVIDER_INTEGRATION.md).
- Deployment steps: [DEPLOYMENT.md](DEPLOYMENT.md), section "Flights".

### Environment variables (Render)

| Variable | Needed for |
| --- | --- |
| `FLIGHT_BOOKING_PROVIDER`, `DUFFEL_API_TOKEN`, `DUFFEL_WEBHOOK_SECRET` | search and booking |
| `FLIGHT_DATA_KEY` | booking and saved travellers; keep a safe copy |
| `FLIGHT_TRACKING_PROVIDER`, `FLIGHTAWARE_API_KEY`, `FLIGHTAWARE_DAILY_BUDGET_USD` | live tracking and status |
| `MAP_PROVIDER`, `MAPBOX_ACCESS_TOKEN` | indoor maps (optional) |
| `AMADEUS_CLIENT_ID`, `AMADEUS_CLIENT_SECRET` | not used; Amadeus closed self-service on 17 July 2026 |
| `PAYMENT_MODE` and the Razorpay or UPI variables | already in use for trains and buses |

### Installed packages

`maplibre-gl` 6.23.1, `mapbox-gl` 3.37.1 and `three` 0.188.0 (website, loaded only on pages with a map or 3D), `@photostructure/tz-lookup` 11.8.0
(server). Map data: OpenFreeMap / OpenStreetMap. Airport data: OurAirports (public domain) and Wikidata (CC0): 5,409
airports and 903 airlines.

## Test report

All on this computer, with a local test database and test payments. "Stand-in" means a local program that answers like the
supplier: no call with a real Duffel, FlightAware, Mapbox or Razorpay key has been made.

| Item | Surya Airlines | Other airlines |
| --- | --- | --- |
| Domestic search | **Passed** | **Blocked:** TBO or TripJack contract, and an adapter |
| International search | **Passed** in tests; needs a flight abroad entered | **Blocked:** Duffel. Passed with a stand-in |
| Airline filters | **Passed** | Passed with a stand-in |
| Secure passenger storage | **Passed** | **Passed** |
| Booking confirmed only by the airline's order | **Passed**, Surya's own order | **Blocked:** Duffel. Passed with a stand-in |
| Payment checked by the server | **Passed** with test payments. **Blocked** for real ones: Razorpay, or the UPI check by hand | same |
| E-ticket only after confirmation | **Passed** | Passed with a stand-in |
| Real aircraft positions | **Passed** with reported test positions; needs a device on board | **Blocked:** FlightAware. Passed with a stand-in |
| Marker updates and replay | **Passed** | Passed with a stand-in |
| Routes | **Passed:** reported path only, never a guessed one | Passed with a stand-in |
| Airport data | **Passed** | **Passed** |
| Indoor maps only where supported | **Blocked:** Mapbox token. Hidden without one | same |
| Real flight status | **Passed**, from staff reports | **Blocked:** FlightAware |
| Admin permissions | **Passed** | **Passed** |
| Trains and buses still working | **Passed:** all their existing tests; train and bus search tried in a browser | |
| No invented data | **Passed** | **Passed** |
| Graceful API errors | **Passed** | Passed with a stand-in |
| Desktop and mobile | **Passed** at 1280 and 375 pixels wide, in one browser (Chrome). Not tried on a real phone | same |

| Check | Result |
| --- | --- |
| Type checks, website and server | passed |
| Lint | 0 errors, 1 old warning (`AuthContext.tsx`) |
| Website tests | 49 passed |
| Server unit tests | 265 passed |
| Database tests, 10 files | 137 passed |
| Website and server build | passed |

## Security checklist

- [x] Every admin action checks the role on the server; selling, prices and seats are decided only there.
- [x] No secret in the website code or in git. Passport details encrypted, and masked in every answer.
- [x] A test payment can never reach a real airline order.
- [x] Request limits on public, booking and position calls. Admin changes are written to the audit log.
- [x] The live security policy (`firebase.json`) was tried with the map and the 3D: nothing was blocked.
- [ ] `zod` older than 4.6.6 has a high-severity alert. It was in use before this work, across the whole site, and the
  update changes how it behaves, so it needs its own piece of work.

## Known limits

- Surya Airlines: no seat map (the seat is given at check-in), no connecting flights on one ticket, no date changes, and
  no advance passenger lists for immigration.
- A live position needs a device with internet on board. Without one the page shows staff reports, and no position.
- UPI payments are checked by hand. Razorpay would confirm at once.
- GST on tickets and on the service fee is not calculated separately: staff enter the tax per person.
- If Render puts the server to sleep, checks for delays pause until it wakes.
- Borders on the world map are OpenStreetMap's and can differ from India's official ones. Take advice on this before
  publishing.

