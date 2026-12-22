# Surya Travels

**Your Journey. Our Responsibility.**

Surya Travels is a train and bus booking platform for India (INR, Asia/Kolkata, English). Customers search, book,
pay, download e-tickets, track their train or bus live and manage bookings. Staff run the timetable, inventory,
bookings, refunds, users, coupons and site content from a role-based admin dashboard.

- Website: https://suryatravels.web.app/
- Repository: https://github.com/sushanthns05/Surya-Travels

> **What is listed.** Every train and bus on the site is a **Surya Travels service** with its own Surya
> train number or fleet number, timetable and seat inventory. Surya tickets are **not** Indian Railways (IRCTC)
> e-tickets and no railway PNR is issued. Online payments run in **test mode** until live Razorpay keys are
> configured: bookings are confirmed with a clearly labelled test payment and nothing is charged.

## Contents

1. [Features](#features)
2. [Technology stack](#technology-stack)
3. [Architecture](#architecture)
4. [Folder structure](#folder-structure)
5. [Firebase configuration](#firebase-configuration)
6. [Environment variables](#environment-variables)
7. [Authentication setup](#authentication-setup)
8. [Firestore setup](#firestore-setup)
9. [Cloud Functions setup](#cloud-functions-setup)
10. [Payment setup](#payment-setup)
11. [Timetable data (seeding)](#timetable-data-seeding)
12. [Admin bootstrap](#admin-bootstrap)
13. [Local development](#local-development)
14. [Testing](#testing)
15. [Deployment](#deployment)
16. [Security considerations](#security-considerations)
17. [Future provider integrations](#future-provider-integrations)

Detailed documents: [Architecture](docs/ARCHITECTURE.md) · [Database schema](docs/DATABASE_SCHEMA.md) ·
[API](docs/API_DOCUMENTATION.md) · [Security](docs/SECURITY.md) · [Deployment](docs/DEPLOYMENT.md) ·
[Provider integration](docs/PROVIDER_INTEGRATION.md) · [Mobile app & PWA](docs/MOBILE_APP.md) · [Development log](DEVELOPMENT_LOG.md)

**Mobile app:** the website is an installable PWA, and `android/` is a Capacitor Android app built from the same
code (`npm run android:build` for a debug APK). See [docs/MOBILE_APP.md](docs/MOBILE_APP.md).

## Features

**Customers**
- Home page with a working train/bus search widget, popular routes, how-it-works, safety, support and FAQ (FAQ,
  announcements, contact details and policies are editable by admins).
- Train search (`/trains/search`) across 320 stations with autocomplete; city search covers every station in a
  city. Filters (departure/arrival time, class, fare, duration, confirmed-only) and sorting.
- **General and Tatkal quotas.** Tatkal opens one day before the journey (10:00 IST AC, 11:00 IST SL/2S), adds the
  Tatkal charge, allows at most 4 passengers, is not offered in 1A, and confirmed Tatkal tickets are non-refundable.
- Train details (`/trains/:trainId`): route and stops, class-wise fares and live availability (AVAILABLE / RAC /
  WAITLIST), multi-passenger form, fare estimate.
- Bus search (`/buses/search`) with AC/non-AC, seat type, time, price, operator and amenity filters.
- Interactive seat map (`/buses/:busId/seats`): driver position, decks, ladies seats, accessible labels, server-side
  seat holds that expire automatically.
- Checkout (`/checkout/:bookingType`): server-calculated fare, coupons, cancellation terms, T&C acceptance.
- Payment: Razorpay Checkout (server-created orders, signature verification, webhook) or the labelled test payment.
- Confirmation and e-ticket (`/booking/confirmation/:bookingId`): QR code, PDF download, print, cancellation.
- **Live status** (`/train-status`, `/bus-status`): where the train or bus is right now, expected time at every
  station/stop computed against IST, "My station" countdown, delays reported by operations shown prominently.
- Booking status lookup (`/pnr-status`) by Surya reference + contact.
- Account (`/account`): upcoming/past/cancelled journeys, profile, saved passengers, notifications, payment history,
  security (password change).
- Premium Tatkal, Ladies, Senior Citizen and Disability quotas, plus Duty Pass and Emergency issued by admins (Admin → Quotas, off by default).
- Berth preferences that are honoured where possible, and "book only if" conditions (all confirmed, same coach, a lower berth).
- Photo ID for every booking: type and last 4 characters only, checked on board.
- Cancelling only some passengers on a train ticket, each refunded by their own status.
- After booking a train: change the boarding station until the chart, transfer a confirmed ticket once to a family member, and claim a refund for a cancelled train, a long delay or not travelling (Admin → Refund claims).
- Current booking: berths still vacant after the chart are sold until 30 minutes before departure, and `/vacant-berths` shows them by train, date and coach.
- Finding a seat: a 30-day availability calendar, other trains and buses when a class is waitlisted, journeys with one change when there is no direct train, and how often past passengers at the same waitlist position were confirmed.
- With the customer's agreement, a ticket still waitlisted at chart time moves to another train instead of being cancelled.
- Optional concessions for Disability, senior citizens, children and women (Admin → Settings, 0% by default).
- English, Hindi and Kannada for searching, booking, tickets, PNR and live status (language menu in the header). Emails, the PDF ticket and admin pages are in English.
- Coach position on the platform, on the ticket and PNR pages.
- Alerts on phones and browsers, where the customer switches them on: waitlist changes, chart prepared, delays and cancellations.
- Meal orders by train and station, paid to the staff on delivery (Admin → Meals; off by default).
- Cancellation and refunds with PENDING → PROCESSING → SUCCESSFUL / FAILED tracking.

**Admin (`/admin`)** — Super Admin, Operations Admin, Support Agent (server-enforced custom claims)
- Overview with KPIs and charts from Firestore data (verified revenue kept separate from test payments).
- Trains, buses, operators (service lines), routes, schedules (open/close/cancel dates, capacity overrides),
  inventory viewer, **running-delay reports** for trains and buses.
- Bookings (search, filter, pagination, CSV export, cancellation review), refunds, users (roles, block/unblock),
  coupons, content (announcements, FAQs, contact, policies), support tickets, read-only audit log, fee and
  cancellation settings, booking rules (photo ID, segment-wise berths), timetable catalogue loader.

## Technology stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, React Router 8, Vite 8, TypeScript, Tailwind CSS v4, Lucide icons, Recharts, jsPDF, qrcode, zod |
| Backend | Firebase Cloud Functions v2 (Node 22, TypeScript, region `asia-south1`), firebase-admin |
| Data | Cloud Firestore — dedicated named database `suryatravels` |
| Auth | Firebase Authentication (email/password, Google), custom claims `stRole` / `stBlocked` |
| Payments | Razorpay (test mode) + labelled test payment |
| Hosting | Firebase Hosting, site `suryatravels` |
| Tests | Vitest, Testing Library, @firebase/rules-unit-testing, Firebase emulators |

## Architecture

```
Browser (React SPA) ──callable──▶ Cloud Functions (publicApi · customerApi · paymentApi · adminApi)
      │                                   │  zod validation · auth/role checks · rate limits · audit log
      │ read-only (rules)                 ▼
      └──────────────────────────▶ Firestore "(default)"  ◀── razorpayWebhook · releaseExpiredSeatHolds (5 min)
```

All writes that matter (bookings, inventory, payments, refunds, coupons, roles) go through Cloud Functions and
Firestore transactions. The browser reads only public catalogue data and its own records, enforced by security rules.
See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Folder structure

```
├── public/                 favicon, logo
├── src/
│   ├── app/                router, layout
│   ├── components/         common (ui, Logo, filters), navigation, booking, trains, buses, seats
│   ├── contexts/           AuthContext (waits for Firebase to restore the session)
│   ├── firebase/           client initialisation, App Check, emulator wiring
│   ├── hooks/ services/ utils/ routes/
│   └── pages/              home, trains (search, details, live status), buses, checkout, account, auth, info, admin
├── functions/src/
│   ├── shared/             types, pricing, Tatkal, tracking, stations, cities, seat layouts, zod schemas (also used by the web app via @shared)
│   ├── lib/                dispatcher, auth context, errors, rate limit, audit, settings
│   ├── trains/ buses/      search, inventory, live tracking
│   ├── bookings/ payments/ notifications/ auth/ admin/
│   ├── providers/          TrainProvider / BusProvider adapters (Surya inventory, future authorised partners)
│   ├── catalog/            Surya timetable generator
│   ├── api.ts index.ts     operation map and function exports
│   └── __tests__/          unit + emulator integration tests
├── tests/                  frontend unit tests, Firestore rules tests
├── scripts/                emulator launcher, emulator seed script
├── docs/                   technical documentation
├── firestore.rules · firestore.indexes.json · firebase.json · .firebaserc
```

## Firebase configuration

- Project: **`surya-4f39a`** (shared with other apps; see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)).
- Hosting target `suryatravels` → site `suryatravels` (`https://suryatravels.web.app`).
- Firestore: the project's **`(default)`** database (the project is on the Spark plan, which allows no named
  databases). Surya's collections and security rules live there; see the note in docs/DEPLOYMENT.md before deploying rules.
- Functions codebase `surya-travels`, region `asia-south1`.
- Because Authentication is shared across the project, roles live in namespaced custom claims (`stRole`, `stBlocked`)
  that are merged into existing claims, never replacing them.

## Environment variables

**Web (`.env.production`, `.env.development`, template `.env.example`)** — public Firebase web config only.
Anything prefixed `VITE_` is bundled into public JavaScript, so it must never hold secrets.

| Variable | Purpose |
| --- | --- |
| `VITE_FIREBASE_*` | Firebase web app config |
| `VITE_FIRESTORE_DATABASE_ID` | `(default)` |
| `VITE_FUNCTIONS_REGION` | `asia-south1` |
| `VITE_APPCHECK_SITE_KEY` | reCAPTCHA Enterprise site key for App Check (optional) |
| `VITE_USE_EMULATORS` | `true` to use local emulators |

**Functions (`functions/.env`, committed, non-secret)**

| Variable | Default | Purpose |
| --- | --- | --- |
| `FIRESTORE_DATABASE_ID` | `(default)` | Firestore database (a named DB needs the Blaze plan) |
| `PAYMENT_MODE` | `demo` | `demo` = test payments; `razorpay` = Razorpay (disables test payments) |
| `DEMO_PAYMENTS_ENABLED` | `true` | Kill switch for test payments |
| `RAZORPAY_KEY_ID` | – | Public key id (`rzp_test_…`) |
| `TRAIN_PROVIDER` / `BUS_PROVIDER` | `surya` | `surya` (own inventory) or `authorized` (partner adapter) |
| `ENFORCE_APP_CHECK` | `false` | Require App Check tokens on callables |
| `EMAIL_DELIVERY` | `disabled` | `trigger-email` to queue mails for the Trigger Email extension |
| `ALLOW_DEMO_SEED` | `true` | Allows the Super-Admin "Load Surya timetable" action |
| `EMAIL_PROVIDER`, `EMAIL_FROM`, `BREVO_API_KEY` / `RESEND_API_KEY` / `SMTP_*` | — | Ticket emails with the e-ticket PDF, chart emails 4 hours before departure (see `functions/.env.example`) |
| `CHART_EMAIL_TO` | — | Operations addresses that receive every train's reservation chart (PDF + CSV) |
| `SERVICE_START_DATE` | tomorrow (IST) | First day of service written when the timetable is loaded |

**Owner-only (`functions/.env.surya-4f39a`, git-ignored):** `BOOTSTRAP_ADMIN_EMAILS`.

**Secrets (Secret Manager):** `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`.

## Authentication setup

In the Firebase console → Authentication: enable **Email/Password** and **Google**, and add `suryatravels.web.app`
to **Authorized domains**. The app supports registration (name, email, Indian mobile, password), login, Google
sign-in, password reset, email verification, session persistence and protected customer/admin routes. Routes wait
for Firebase to restore the session before redirecting.

## Firestore setup

```bash
firebase deploy --only firestore --project surya-4f39a   # rules + indexes for the (default) database
```

Deploying rules replaces the `(default)` database's existing rules. Check that no other app relies on them first.

Schema: [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md).

## Cloud Functions setup

Requires the **Blaze** plan. Functions are deployed as the `surya-travels` codebase:

```bash
npm --prefix functions install && npm --prefix functions run build
firebase deploy --only functions:surya-travels --project surya-4f39a
```

## Payment setup

1. Create Razorpay **test** keys. Put the key id in `functions/.env` (`RAZORPAY_KEY_ID`), and the secrets in Secret Manager:
   `firebase functions:secrets:set RAZORPAY_KEY_SECRET` and `firebase functions:secrets:set RAZORPAY_WEBHOOK_SECRET`.
2. Set `PAYMENT_MODE=razorpay` and redeploy functions.
3. In Razorpay, add a webhook to `https://asia-south1-surya-4f39a.cloudfunctions.net/razorpayWebhook`
   for `payment.captured`, `payment.failed`, `refund.processed`, `refund.failed`.

Amounts are always computed on the server; bookings are confirmed only after signature verification (or a verified
webhook) and successful inventory confirmation. Live keys must only be used after explicit owner approval.

## Timetable data (seeding)

The Surya timetable (350 trains on 25 corridors, 220 buses on 15 routes, 5+ services per route and 10+ on busy
routes) is generated by `functions/src/catalog/demoCatalog.ts`.

- Local: `npm run seed:emulator` (refuses to run unless pointed at the emulator).
- Production: a Super Admin uses **Admin → Settings → Load Surya timetable** (typed confirmation). It only inserts
  missing documents and never overwrites existing data. Set `SERVICE_START_DATE` beforehand to choose day one.

## Admin bootstrap

There is no public admin registration.

1. Put the owner's email in `functions/.env.surya-4f39a`: `BOOTSTRAP_ADMIN_EMAILS=owner@yourdomain.com` and deploy functions.
2. The owner registers normally, verifies the email, signs in and opens `/admin/access` → **Claim Super Admin**.
   This works only while no Super Admin exists and only for a verified listed email.
3. **Promote/revoke:** Super Admin → Admin → Users → *Grant role by email* or change/remove a user's role.
   Every change is written to the audit log. Remove the bootstrap email afterwards.

## Local development

Prerequisites: Node 22+, Java 17+ (Java 21 recommended), Firebase CLI.

```bash
npm install && npm --prefix functions install
npm --prefix functions run build
npm run emulators          # Firestore (CLI 13 + Java 17) and Auth/Functions (global CLI 15)
npm run seed:emulator      # load the Surya timetable into the emulator
npm run dev                # http://localhost:5173 (uses .env.development → emulators)
```

The split emulator launcher exists because firebase-functions v7 needs Firebase CLI ≥ 15, whose Firestore emulator
requires Java 21. With Java 21 installed, `firebase emulators:start` works directly.

## Testing

```bash
npm run lint && npm run typecheck
npm test                   # frontend unit tests (forms, filters, seat map, fares, guards)
npm run test:functions     # backend unit tests (pricing, Tatkal, tracking, catalogue, allocation)
npm run test:emulators     # booking/payment/security integration tests + Firestore rules tests
```

## Deployment

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for prerequisites, order and verification. In short:

```bash
npm run build
firebase deploy --only firestore,functions:surya-travels,hosting:suryatravels --project surya-4f39a
```

## Security considerations

Restrictive Firestore rules (owner-only records, no client writes to bookings/payments/inventory/roles), server-side
role checks, input validation, rate limits, idempotency keys, transactional seat locking, signature-verified payments,
audit logs and App Check support. See [docs/SECURITY.md](docs/SECURITY.md).

## Future provider integrations

Search, availability, booking and cancellation go through `TrainProvider` / `BusProvider` adapters. Selling Indian
Railways tickets requires an authorised IRCTC arrangement; selling third-party bus operators' seats requires an
operator or aggregator API. See [docs/PROVIDER_INTEGRATION.md](docs/PROVIDER_INTEGRATION.md).
