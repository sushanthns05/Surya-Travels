# Development log

## Status — 19 Dec 2026

| Phase | Status |
| --- | --- |
| 1 Repository inspection and architecture | Done. Project `surya-4f39a` (shared), hosting site `suryatravels`, empty Git repo |
| 2 Project initialisation and design system | Done. Vite + React 19 + Tailwind v4, Surya brand, logo, UI kit |
| 3 Customer frontend | Done. Home, search, details, seats, checkout, payment, confirmation, account, info pages |
| 4 Auth and Firestore | Done. Email/Google auth, profile, Firestore `(default)` DB (Spark plan) |
| 5 Train search and booking | Done. 350 Surya trains, General + Tatkal quotas, berth allocation, RAC/WL |
| 6 Bus search, seat map, inventory | Done. 220 Surya buses, transactional holds, ladies seats, expiry job |
| 7 Checkout and payments | Done. Server pricing, coupons, Razorpay test architecture, labelled test payment |
| 8 Confirmation, PDF, account | Done. QR e-ticket, PDF, print, history, cancellation and refunds |
| 9 Admin dashboard | Done. Analytics, trains, buses, routes, schedules, delays, bookings, refunds, users, coupons, content, audit |
| 10 Security rules and hardening | Done. Restrictive rules, rate limits, idempotency, audit, headers/CSP |
| 11 Tests | Done. All suites passing (below) |
| 12 Production build and deploy | Build OK. **Deploy pending owner approval and prerequisites** |
| 13 GitHub and documentation | README, docs/*, CI workflow written; first commit made locally |

## Later additions (owner requests)

- 320 stations across all states, including coastal Karnataka and Konkan (Kundapura, Byndoor, Bhatkal, Murdeshwar,
  Karwar, Goa, Ratnagiri...). Compiled independently, not scraped.
- Surya-owned trains with unique names and numbers: 5 per direction on every corridor and 10 on busy ones. Buses likewise.
- Tatkal quota.
- Live train and bus status ("where is my train" style) with prominent delay display, plus admin delay reporting.
- Services converted from "demo" to Surya's own services starting 20 Dec 2026; payments stay in labelled test mode.

## 20 Dec 2026 — Tatkal engine

- Train Tatkal is 25% of every class (admin-configurable). It has its own berth range, opening and closing times,
  ₹75 charge, 10-minute payment hold and a TQ waitlist. Unsold Tatkal berths go to General when Tatkal closes, and
  waiting General passengers are confirmed straight away.
- Bus Tatkal: 20% of seats (rear, not ladies' seats). The server picks group seats together and holds them for
  5 minutes. ₹50 charge.
- Admin → Tatkal: rules, per-run quota changes, live bookings, holds, failures, releases, analytics, CSV export.
- Socket.IO `tatkal:*` events with live countdowns on the train and bus pages; REST aliases under `/api/tatkal`.
- Docs: TATKAL_BOOKING, SEAT_ALLOCATION, TATKAL_API, TATKAL_SECURITY.
- Also: emails only (SMS removed) with automatic retries; admin refund controls (amount, UTR, status).

## Test results (local emulators)

| Suite | Result |
| --- | --- |
| Frontend unit (Vitest) | 28 / 28 |
| Functions unit | 66 / 66 |
| Booking, payment, Tatkal and security integration (emulator) | 44 / 44 |
| Firestore rules | 15 / 15 |
| Lint / typecheck / production build | pass |

## Configuration still required (owner)

- Render env: `FIRESTORE_DATABASE_ID=(default)`, `FIREBASE_SERVICE_ACCOUNT_JSON`, `BOOTSTRAP_ADMIN_EMAILS`.
- Enable Email/Password and Google sign-in; authorised domain.
- `functions/.env.surya-4f39a` with `BOOTSTRAP_ADMIN_EMAILS`.
- Razorpay test keys (optional), App Check key (optional), email provider (optional).
- GitHub: push access, then Workload Identity Federation secrets and `ENABLE_DEPLOY=true` for CI deploys.

## 2026-12-20 — Live train GPS, speed and delay reasons

- Crew phones send train GPS (`POST /api/tracking/trains/location`); the map shows the real position, speed in km/h, delay measured from GPS, and expected times at every stop.
- Delay reasons (required) for trains and buses, with a timeline of updates on the tracking page.
- Tracking page: live speed, next-station countdown, train gliding along the line between updates, delay banner, current stop kept in view.
- Timetable speed profile (speeds up, cruises, brakes; ghats slower), worked out every second on the page.
- Admin delay form: On time / Delayed switch with required reason.
- Three dedicated SMVT Bengaluru coastal trains via Mysuru (to Karwar 93901/02, Honnavar 94001/02, Murdeshwar 94101/02); new stations Ramanagaram (RMGM) and Channapatna (CPT).

## 2026-12-22 — Booking features, phase 1

- Berth preferences are honoured, groups are kept in one coach, and customers can set a "book only if" condition.
- Segment-wise berths: a berth can be sold again where the first passenger gets off. Off by default (Admin → Settings → Booking rules), with a trial check of the berth records first.
- Some passengers on a train ticket can be cancelled while the others travel. Refunds follow each passenger's own status, so one confirmed passenger no longer makes waiting ones pay full charges.
- Photo ID is compulsory (type and last 4 characters only). Full Aadhaar numbers are never collected.
- Fixed: Tatkal berths cancelled after Tatkal closed were never sold again; they now go to General.
- A booking can have several refunds; together they can't exceed what was paid.

## 2026-12-22 — Booking features, phase 2: quotas

- New quotas: Premium Tatkal, Ladies, Senior Citizen, Disability (customers), Duty Pass and Emergency (admins only). All off until switched on in Admin → Quotas, with berths per class.
- Unsold quota berths go to General when Tatkal closes, waiting passengers first.
- Premium Tatkal fares rise as berths sell, up to an admin limit, and are never charged above the total the customer saw. No refund once confirmed.
- No data migration: berths are kept back inside the General inventory, so existing bookings are untouched.

## Known limitations

- Train GPS needs a crew phone on board running /driver/tracking (Train tab); otherwise live status = timetable + reported delays.
- Not IRCTC: no railway PNRs; railway integration needs IRCTC authorisation (docs/PROVIDER_INTEGRATION.md).
- Local Firestore emulator needs Java 17+ (CLI 13) or Java 21 (CLI 15).
