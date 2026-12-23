# Provider integration

## Today

Every train and bus sold on Surya Travels is a **Surya Travels service**: the timetable, seat inventory, tickets and
live status are Surya's own. They are served by `DemoTrainProvider` and `DemoBusProvider` (provider id `surya`; the
class names are historical), which read Surya's Firestore inventory. Tickets carry a Surya reference (`ST…`). They are
not Indian Railways e-tickets, and no railway PNR is issued.

## Adapter interfaces (`functions/src/providers/types.ts`)

- `TrainProvider`: `searchTrains`, `getTrainDetails`, `getAvailability`, `getFare`, `bookTicket`, `getBookingStatus`, `cancelTicket`
- `BusProvider`: `searchBuses`, `getBusDetails`, `getSeatAvailability`, `getFare`, `holdSeats`, `bookTicket`, `cancelTicket`

The registry (`providers/registry.ts`) picks the implementation from `TRAIN_PROVIDER` / `BUS_PROVIDER`
(`surya` or `authorized`). `FutureAuthorizedTrainProvider` / `FutureAuthorizedBusProvider` are stubs. Every method
throws `failed-precondition` with an explanation until a partner is wired in, so the app never shows invented data.

## Indian Railways (IRCTC) — what authorisation is needed

- **Reserved e-ticket booking** on Indian Railways can only be done through IRCTC or an entity IRCTC has authorised
  (for example as an authorised B2C partner or under its agent/service-provider schemes). That requires a commercial
  agreement, compliance checks and IRCTC-issued API credentials. Surya Travels must not scrape IRCTC, automate its
  website, bypass CAPTCHA or resell tickets booked in someone else's account.
- **Information services** (PNR status, train schedules, live running status from Indian Railways' systems) are a
  separate matter, provided by Indian Railways/CRIS or licensed data partners under their own terms.
- Contact IRCTC's business/partner channels for the current schemes, fees and technical onboarding. Terms change, so
  confirm the current requirements directly with IRCTC rather than relying on this summary.

When credentials exist:

1. Store them in Secret Manager (`firebase functions:secrets:set …`), never in `VITE_` variables.
2. Implement `FutureAuthorizedTrainProvider` methods against the partner API; map partner classes, quotas (including
   Tatkal) and statuses to the shared types.
3. Implement `lookupRailPnr` using the partner's PNR enquiry.
4. Set `TRAIN_PROVIDER=authorized` for the railway catalogue (or route by provider id per train) and deploy.

## Bus operators and aggregators

Third-party operators' seats can be sold only through that operator's or an aggregator's API under contract. Implement
`FutureAuthorizedBusProvider`: map seat layouts to `shared/seatLayouts.ts`, use the partner's hold/block call inside
`holdSeats`, and confirm in `bookTicket` from `finalizeBooking`. Keep Surya's own buses on the `surya` provider.

## Flights

**Surya Airlines** is Surya's own airline: `functions/src/flights/surya` holds its timetable, seats, tickets and tracking,
and needs no supplier. It uses the same `FlightBookingProvider` methods as any other, so the rules for payment and
confirmation are the same. Flights of other airlines are shown only once a supplier is connected.

- **Sales:** `FlightBookingProvider` in `flights/booking/provider.ts`; the Duffel adapter is `flights/booking/duffel.ts`.
  A second supplier, such as TBO or TripJack for Indian domestic flights, needs its own adapter with the same methods
  and a line in `flights/search.ts`. It has not been written, because it needs their contract and test access.
- **Tracking and status:** `flights/tracking/aeroapi.ts` (FlightAware AeroAPI).
- **Maps:** OpenFreeMap by default, Mapbox with a token for indoor airport maps.
- **Airports and airlines:** OurAirports (public domain) and Wikidata (CC0), rebuilt with
  `node scripts/build-flight-reference.mjs` or from Admin → Aviation → Directory.

Accounts to open are listed in `FLIGHT_ACCOUNTS_TO_OPEN.md`.

## Live tracking

Live status is computed from the Surya timetable plus delays reported by Surya operations. Adding GPS later: write
positions or delays into `trainRunStatus` / `busRunStatus` from a trusted backend (device gateway or telematics
webhook). The page already reads those documents.
