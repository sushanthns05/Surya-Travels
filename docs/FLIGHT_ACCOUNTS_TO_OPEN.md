# Flights: accounts to open now

Checked on 23 December 2026. Nothing here has been signed up for or paid for. Opening an account, accepting terms and
giving business documents must be done by you.

Put every key in the Render environment settings. Never put one in a `VITE_` variable, in git or in chat.

## Surya Airlines' own flights

No supplier account is needed. The website needs only `FLIGHT_DATA_KEY` in Render. The airline itself needs, before the
first ticket is sold: an air operator certificate and route permission from DGCA, an airline code from ICAO, and one from
IATA for airport and agency systems. Until then the site shows flight numbers as "SURYA 101". Flights abroad also need the
other country's permission and advance passenger lists to immigration, which the site does not produce yet.

## The short version

| Need | Who | Cost seen today | Can it be ready by 25 December? |
|---|---|---|---|
| Sell international flights | Duffel | $3 per order, 1% of managed-content orders, $2 per paid extra, 2% on currency conversion | Only if Duffel accepts an Indian business and finishes its checks in time. **Ask them first.** |
| Sell Indian domestic flights | TBO or TripJack (Indian suppliers) | By agreement | **Unlikely.** TBO says it needs 4 to 5 working days just to check the test cases |
| Live aircraft and flight status | FlightAware AeroAPI, **Standard** plan | $100 a month minimum, then per request | Possible, it is self-service |
| Indoor airport maps | Mapbox | Free up to 50,000 map loads and 10,000 indoor tiles a month | Yes |
| World map | OpenFreeMap | Free, business use allowed | Yes, no account needed |

## 1. Duffel: international flight sales

- Sign up: https://app.duffel.com/join
- Ask support before anything else: "Can a business registered in India go live, and can it be billed or settled in INR?"
  Duffel's public pages do not answer this, so treat it as open.
- Its airline list has Emirates, Qatar Airways, Singapore Airlines, Etihad, Lufthansa, British Airways, Malaysia
  Airlines, Thai, Turkish, Cathay Pacific, JAL, ANA, United, American, Air France and KLM.
- Its airline list does **not** have Air India, Air India Express, IndiGo, Akasa Air, SpiceJet, Alliance Air or AirAsia.
- Tickets are paid for from a prepaid Duffel balance, so it needs money in it before the first sale.
- Keys: `DUFFEL_API_TOKEN` (starts with `duffel_live_`) and `DUFFEL_WEBHOOK_SECRET`.

## 2. An Indian supplier: domestic flights

- TBO: https://www.tboair.com (technical contact in its documentation: apiintegrationteam@tbo.com)
- TripJack: https://tripjack.com
- Ask each: which of IndiGo, Air India, Air India Express, Akasa Air, SpiceJet and Alliance Air are included, the
  deposit, and whether a fixed server IP address is needed (TBO asks for one; check your Render plan).
- The supplier needs its own connection in the software. That is written after you choose one.

## 3. FlightAware AeroAPI: live tracking and flight status

- Sign up: https://www.flightaware.com/commercial/aeroapi/
- Choose **Standard**. The Personal plan does not allow use on a customer website.
- Ask them to confirm in writing: showing positions to the public, the credit line they want, how long data may be
  kept, and how well India is covered. Their public pages do not say.
- Key: `FLIGHTAWARE_API_KEY`.

## 4. Mapbox: indoor airport maps (optional)

- Sign up: https://account.mapbox.com/auth/signup/
- Create a **public** token (starts with `pk.`) limited to https://suryatravels.web.app.
- Indoor maps are marked experimental and cover a little over 200 airports.
- Key: `MAPBOX_ACCESS_TOKEN`, with `MAP_PROVIDER=mapbox`.

## 5. Razorpay: strongly advised for flights

Flight prices usually expire within about 30 minutes. The site now takes direct UPI payments that a person checks by
hand, so a fare can expire before the payment is approved, and the customer must then be refunded. Razorpay confirms a
payment within seconds. Sign up at https://razorpay.com, then set `PAYMENT_MODE=razorpay`, `RAZORPAY_KEY_ID`,
`RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET`. `PAYMENT_MODE` also changes train and bus payments, so
test those at the same time.

## Not used

- **Amadeus**: its self-service portal closed on 17 July 2026. Only the Enterprise contract is left.
- **OpenSky, Flightradar24 and airline websites**: not used, because free or scraped data is not licensed for a
  business site.
