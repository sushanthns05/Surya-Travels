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

## 2026-12-22 — Booking features, phase 3: after booking

- Customers can choose a later boarding station until the chart is prepared; the fare and berth don't change.
- A confirmed ticket can be transferred once to a family member, until 24 hours before departure, with an audit entry.
- Current booking: vacant berths are sold after the chart as confirmed berths only. RAC is no longer sold after the chart, and online sales stop 30 minutes before departure (before, they stopped at departure).
- Public page of vacant berths by train, date and coach (`/vacant-berths`), with nothing about passengers.
- Refund claims for a cancelled train, a long delay or not travelling, checked against Surya's records and decided in Admin → Refund claims.
- Each feature can be switched off in Admin → Settings → Booking rules. No data migration.

## 2026-12-23 — Booking features, phase 4: finding a seat

- Availability calendar on the train details page: 30 days at a time, with places left or the waitlist position, and the fare.
- A waitlisted class or ticket shows other Surya trains and buses with confirmed seats.
- With the customer's agreement (checkout or ticket page), a fully waitlisted General ticket moves to another train when the chart is prepared, instead of being cancelled. Same PNR, nothing more charged, no fare difference refunded.
- Journeys with one change when no direct train runs, with at least 60 minutes to change. Each train is a separate ticket.
- Waitlist chance from Surya's own past charts, shown only from 20 past passengers at about the same position. Past charts are counted once, by a job that is safe to repeat.
- Optional concessions for Disability, senior citizens, children and women (Admin → Settings, 0% by default), worked out on the server and shown as fare lines. Never on Tatkal or Premium Tatkal, and those places can't be transferred.
- The refund table in Admin → Settings no longer makes the page too wide on phones.

## 2026-12-23 — Booking features, phase 5: service

- Hindi and Kannada for the customer screens. The English sentence is the key (`src/i18n`); `tests/unit/i18n.test.ts` fails if a sentence has no translation or a wrong placeholder. To add text: write it with `tr("…")` and add it to `hi.ts` and `kn.ts`. Still English: emails, PDF ticket, account and sign-in pages, the UPI payment panel, the live train map page, admin pages, and text edited in Admin (FAQ, policies, announcements).
- Coach position: admins set each train's order (Admin → Trains) and the stations where it reverses. Until then the usual order is shown and labelled as such.
- Push alerts through Firebase Cloud Messaging, per device, next to the existing emails: waitlist changes, chart prepared, delays from 15 minutes (Admin → Settings) and cancelled runs. Android needs `android/app/google-services.json` (docs/DEPLOYMENT.md).
- Meal orders: menu, stations and cut-off set by admins. The order is recorded only and paid on delivery; no payment code is involved. Off by default.
- Fixed: editing a train or bus in Admin cleared its service dates, Tatkal override and featured flag.
- Fixed: header, footer, home, tracking and bus results were too wide on some phones and tablets.

## 2026-12-25 — Crew GPS tracking works in browsers

- Crew start a bus with its number (ST-B0001), as well as its internal id. Before, only the id worked and the number gave "Bus not found".
- The website's `Permissions-Policy` header blocked location for the whole site (`geolocation=()`), so no browser could send GPS. It is now `geolocation=(self)`, and `tests/unit/siteHeaders.test.ts` keeps it that way.

## 2026-12-25 — Airport clocks that changed in 2026

- Morocco has been on GMT all year since 20 September 2026, and Cuba kept summer time this winter. The suggested Casablanca and Havana flights were planned on the old clocks, so their local times were an hour out. This is also why GitHub's check failed from 23 December: its time zone data was newer than the computer the plan was made on.
- `functions/src/shared/zones.ts` lists the recent changes (also western Canada and Manitoba), so times no longer depend on how old the time zone data of a server, phone or browser is.
- The suggested timetable was regenerated: only flights 3007, 3008, 4021 and 4022 changed. Flights already loaded from Admin keep their old times until staff change them.

## 2026-12-25 — Travel insurance

- Optional insurance on trains, buses, flights and counter tickets, at ₹0.25 to ₹0.75 per passenger for each journey (each way on a return flight). Every company has its own price. Nothing is preselected at checkout.
- Companies are kept in Admin → Insurance. None is preloaded: a company can be offered only with a policy number, sum insured, claims phone and a link to its terms, so customers see no insurance until staff add one.
- The premium is its own fare line, on top of the fare, fee and GST. Bookings store the price and cover they were sold with. If a price changes during checkout, nothing is booked and the customer is told.
- Not covered or charged: children under 5 (including infants). Waitlisted passengers are covered only once they get a berth or RAC.
- Refunds: the premium stays with the insurance company when a customer cancels. It is returned when Surya cancels the service or a waitlisted ticket is not confirmed.
- Admin → Insurance → Insured passengers lists up to 31 days with the amount due to each company, and downloads as CSV. Nothing is sent to insurance companies automatically.

## 2026-12-25 — New train list from 26 December 2026

- `functions/src/catalog/trainList.json` holds Surya's own list: 978 routes with one train a day each way (14101–15078, back 24101–25078), and a train every 2 hours each way on six busy routes (15101–15209, back 25101–25209). No two trains leave the same station at the same time.
- The switch happens once, when a Super Admin loads the Surya timetable (Admin → Settings). It starts on 26 December, or the day after it is loaded if that is later. Every other train gets its last day of service the day before; its record stays for old tickets, refunds and trains still on their way.
- Tickets on those trains move to the new train nearest their time (same class, confirmed berths, same PNR, nothing more to pay), and the passenger is emailed and may cancel before departure for everything paid. A ticket no new train can take is cancelled with a full refund. The page shows the numbers first; loading again finishes an interrupted switch.
- The home page has a large announcement in three languages until 15 January 2027 (`NewTimetableBanner.tsx`).
- The first version of the list was too fast. Trains now average about 75 km/h between stops (38 km/h on a ghat, 70 km/h for Locals) plus 4 to 5 minutes a stop: 14109 leaves KSR at 18:50 and reaches Byndoor at 03:35, 1½ to 2 hours before an ordinary train. Departures from the first station, stops, halts and fares did not change. Trains already at 57 km/h or less overall kept their times.
- Loading the timetable again brings loaded trains to these times. Tickets already booked on them get the new times by notice and email (same berth and fare); a run that has already left keeps the times it started with.

## 2026-12-25 — Master list

- My account → Master list replaces Saved passengers. Customers keep themselves and their family (up to 20 people) with relationship, date of birth or age, gender, berth preference, nationality and, if they like, the type and last 4 characters of a photo ID. People saved before stay on the list.
- Ages come from the date of birth, for the day of travel. Someone saved with only an age is marked, because that age never changes.
- Train and bus bookings show the list as boxes to tick. Each tick fills one passenger, up to the quota's limit. Buses fill the seats held, keep men out of seats for women, and let two passengers change places.
- At checkout, the photo ID is filled in for the passenger who carries it, and is never replaced once typed by hand. Passengers typed in can be saved to the list with one tick (off by default). A failure to save never stops a booking.
- Flights offer the same people for name, date of birth and gender. Passports stay in the separate, encrypted flight list.
- Stored in `users/{uid}/savedPassengers`, read only by its owner. A full ID number is refused by the server.

## 2026-12-25 — Berths on tickets moved to another train

- A moved ticket showed the old train's berth as "Booking status" (S5 / 42) next to the new one (S1 / 2). The ticket page, PDF, PNR status and passenger chart now show only the berth on the train the ticket is on; "WL 5" or "RAC 1" stays, because it says how the ticket was booked. This also covers tickets moved earlier.
- The notice on a moved ticket names the new coach and berths.

## 2026-12-25 — About Surya Travels

- `/about` (menu and footer) has the vision, mission, story since 2018, the founder and leaders, what Surya runs and how to reach it, in three languages. The details came from the founder.
- Registration numbers and awards are left out until they are checked against the certificates.

## 2026-12-26 — Tracking, wording and first download

- The tracking page suggests trains from the running list. "Driver GPS Portal" is shown only to drivers and "Admin Fleet Dashboard" only to admins; the pages stay guarded as before.
- The homepage, footer, page description and app name say that Surya runs its own trains, buses and flights.
- The timetable notice is a slim strip with Details; dismissing it is remembered in the browser. Support contacts show the standard ones until the saved ones arrive. A search longer than 5 seconds says the server is waking up and can be retried.
- `public/robots.txt`, `public/sitemap.xml` and Open Graph tags (`public/og-image.png`). Add new public pages to the sitemap.
- Less-used pages load on demand (`router.tsx`): the first script went from 867 KB to 450 KB. Checkout and payment stay in it.
- 24109 leaves Karwar at 18:00 and reaches Bengaluru at 05:30; 24132 leaves Karwar at 21:45. Live once the timetable is loaded in Admin.
- Fixed: `offset` did nothing on Supabase, so "Load more" in Admin repeated the first page and trains looked duplicated.

## 2026-12-26 — zod 4 (security update)

- `zod` 3.25.76 → 4.6.7 on the server and the website, for the high-severity alert GHSA-mrhx-c7xc-m3w5: a huge list in one request could use up the server's memory.
- `functions/src/shared/zod.ts` sets zod up once. It keeps the short error texts of zod 3 ("Required") and stops zod from building code from text, which the website's security policy blocks.
- Tables by class (fares, capacity, held berths, flat charges) may still list only some classes (`z.partialRecord`).
- The coupon check now takes at most 6 passengers and 10 seats, like the fare quote. Without a limit the update alone did not protect it.
- Checked by running old and new rules side by side on random requests. Differences left: an oversized list gets one message instead of one per item, an emoji counts as one character, and numbers beyond 2^53 are refused.

## 2026-12-26 — "Update available"

- The website keeps the installed version, whole, on the device and serves it until the customer presses "Install update". Closing and reopening changes nothing. The Android app offers the download of a newer APK. How to release: `docs/UPDATES.md`.
- A waiting service worker was not used, because browsers start it by themselves once every tab is closed. The installed version is a record in the cache instead, and `public/sw.js` only reads it.
- One version number, in `package.json`, for the website, `version.json`, `versionName` and `versionCode`. A deploy with changed files under the same number is refused.
- Required updates stop new bookings, never a booking in progress or a payment. The payment code was not changed.
- `npm run test:update` plays it through in a real browser; `olderApps.test.ts` sends the server the requests of 1.1.0.

## 2026-12-28 — Sign-in stuck on "Signing in…" (3.0.1)

- On Supabase every transaction on the server runs one at a time, and the request limits used that line too. One stalled database request, from anybody, kept every sign-in waiting without end. A fingerprint sign-in waited there before it asked for the finger, so no sensor appeared.
- `runTransactionOn(key, …)` (`lib/firebase.ts`) gives records that no other transaction touches a line of their own: request limits and `quickSignIns`. Seats, bookings and money stay in the single line.
- Every database request ends after 15 seconds (`lib/supabase.ts`).
- The fingerprint uses the challenge fetched when the page opens, so the sensor is asked for at once. After 5 seconds the page says the server is waking up; after 30 it can be tried again. A password sign-in waits at most 4 seconds for the profile.
- Trouble reaching Firebase no longer deletes the PIN of a device; only a deleted account does.
- `/health` shows `quickSignIn: "ready"` when the server can give out sign-in tokens.

## 2026-12-28 — PINs and passwords change every 50 days (3.1.0)

- `functions/src/auth/secrets.ts`: a PIN or password lasts 50 days, and none of the last three can be used again. The limits are in `shared/pin.ts`.
- `signInSecrets/{uid}` (server only) keeps salted scrypt hashes of the last three of each and when the password was set. The PIN's date is on the device record (`pinSetAt`).
- PIN: `quickSignIn` gives no token for an old PIN, also with the fingerprint, until `newPin` comes with it. Setting the device up again does not start the 50 days again.
- Password: Firebase keeps it, so it is changed through `changePassword`, within 10 minutes of signing in with the old one. After every sign-in `signInCheck` says whether it is due; the website then asks for a new one before going on. This part is enforced by the app, not by every server call.
- The reset email cannot check old passwords. An old one set that way is noticed at the next sign-in with it and must be changed.
- Passwords from before this rule count from the first sign-in after it, PINs from when they were set up.

## 2026-12-28 — Signing in while the server is starting (3.1.1)

- Reported: no fingerprint prompt and a PIN that keeps loading. Not reproduced: the live server answered in 1 to 3 seconds, also after 17 quiet minutes. Whenever it does restart (Render's free plan also stops a service after 15 minutes without visitors, for about a minute), 3.0.1 gave up on signing in after 30 seconds. Calls now wait up to 90 seconds.
- Fingerprint: the challenge for the next sign-in is given out ahead and kept on the device (`next` in `surya-quick`, 30 days, one device, works once), so the sensor is asked for without the server.
- `lib/startup.ts`: after a stop the server opens at once and loads trains and buses afterwards. A new version (`RENDER_GIT_COMMIT` differs from `meta/server`) still loads them first, because the old server keeps answering meanwhile. The once-only repair jobs run after that.
- Admin-added stations are read again in the background; only the first request waits for them.
- `/health` shows how long starting took, how long the server has been up, its memory, and how long the last sign-in requests took (nothing about who).

## Known limitations

- Push delivery to a real phone or browser has not been tried yet; the local emulators can't send it.
- The Hindi and Kannada texts have not been read by a native speaker.

- Train GPS needs a crew phone on board running /driver/tracking (Train tab); otherwise live status = timetable + reported delays.
- Not IRCTC: no railway PNRs; railway integration needs IRCTC authorisation (docs/PROVIDER_INTEGRATION.md).
- Local Firestore emulator needs Java 17+ (CLI 13) or Java 21 (CLI 15).
