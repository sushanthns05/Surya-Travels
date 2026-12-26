# Architecture

## Overview

```
┌──────────────────────── Browser (React 19 SPA, Firebase Hosting site "suryatravels") ────────────────────────┐
│ pages/ (customer + /admin)  ·  services/api.ts (callable envelope)  ·  AuthContext  ·  App Check (optional)   │
└──────────────┬───────────────────────────────────────────────────────────────┬────────────────────────────────┘
               │ httpsCallable {op, data}                                      │ Firestore reads (rules-checked)
               ▼                                                               ▼
┌──────── Cloud Functions v2 · asia-south1 · codebase "surya-travels" ────────┐   ┌── Firestore DB "(default)" ─────┐
│ publicApi   customerApi   paymentApi   adminApi        (dispatcher)          │──▶│ trains, buses, bookings, ...   │
│ razorpayWebhook (HTTPS)   releaseExpiredSeatHolds (every 5 min)              │   └────────────────────────────────┘
│ lib/: auth context · zod validation · roles · rate limit · audit · errors    │
│ domain: trains · buses · bookings · payments · notifications · admin · auth  │──▶ Razorpay API (server-side keys)
│ providers/: TrainProvider · BusProvider adapters                             │
│ shared/: pricing · Tatkal · tracking · stations · layouts (also used by web) │
└──────────────────────────────────────────────────────────────────────────────┘
```

## Request pipeline

Each callable function receives `{ op, data }`. The dispatcher looks the operation up in `api.ts`, where each entry is
`op({ schema, access, rate, handler })`:

1. **App Check** — enforced when `ENFORCE_APP_CHECK=true`.
2. **Access** — `"public"`, `"user"` (signed-in, not blocked) or a list of admin roles read from the `stRole` custom claim.
3. **Rate limit** — per user/IP window stored in Firestore.
4. **Validation** — zod schema; unknown fields are stripped. Import `z` from `shared/zod.ts`, never from `"zod"`. Give every list a `.max()`: only then is an oversized one refused without checking each item.
5. **Handler** — domain logic, Firestore transactions.
6. **Errors** — `AppError` codes map to `HttpsError`; unexpected errors are logged without passenger data and returned as `internal`.

## Booking flow

1. Search (`searchTrains` / `searchBuses`) → results from the provider adapter with live availability.
2. Bus: `holdBusSeats` reserves seats in a transaction (`seatHolds` + `busInventory`), expiring after the configured hold time.
3. `quoteBooking` prices on the server (base fare, Tatkal charge, convenience fee, GST, coupon).
4. `createBooking` (idempotency key) re-prices, checks the start date, quota and Tatkal window, and creates a `PENDING_PAYMENT` booking.
5. `createPaymentOrder` → Razorpay order (or test-payment order).
6. `verifyPayment` / `razorpayWebhook` / `completeDemoPayment` → `finalizeBooking` transaction: checks amount, allocates
   berths (train) or converts the hold (bus), confirms the booking and records the payment. This runs idempotently.
7. Notifications are written to `users/{uid}/notifications`; email is queued only when a provider is configured.

## Trains

- **Timetable:** 25 corridors with 5 services per direction (10 on busy corridors), generated in `catalog/demoCatalog.ts`.
  Every train has a unique Surya number (90000-series) and name.
- **Inventory:** `trainInventory/{trainId}_{startDate}_{class}[_TQ]`. Counters for confirmed, RAC and waitlist; berths are
  allocated in the finalize transaction, and cancellations promote RAC/WL.
- **Tatkal (`shared/tatkal.ts`):** separate ~10% quota, opens at 10:00/11:00 IST the day before, Tatkal charge per class,
  at most 4 passengers, no RAC, TQWL up to 20, and confirmed Tatkal tickets are non-refundable.
- **Service start:** `serviceStartDate` on each train/bus; `runsOn()` hides and blocks dates before it.

## Live status (tracking)

`shared/tracking.ts` is pure and shared by server and client:

- `buildRunStops(startDate, stops, delayMin, fromIndex)` → scheduled and expected epochs for each stop (IST),
  handling overnight days and midnight-crossing halts.
- `computeRunState(stops, now)` → NOT_STARTED / AT_STATION / BETWEEN / COMPLETED / CANCELLED, with interpolated
  km covered and the next stop.

`getTrainRunningStatus` / `getBusRunningStatus` pick the relevant run (the oldest one still moving, else the next) and
attach the ops-reported delay from `trainRunStatus` / `busRunStatus`. The browser recomputes position every second,
using the server-clock offset, and refetches every 60 s. There is no GPS feed: positions come from the timetable plus
reported delays.

## Frontend

- `src/app/router.tsx` — lazy routes; `RequireAuth` and `RequireAdmin` wait for the auth state to be restored.
- `src/components/common/ui.tsx` — design system (Button, inputs, Alert, Badge, Modal, Tabs, Money, StatusBadge...).
- `@shared` alias → `functions/src/shared`, so fares, Tatkal rules and tracking maths are identical on both sides.
- Ticket PDF: jsPDF + QR code (verification URL containing only the booking reference).

## Admin

`/admin` renders only for users whose ID token has `stRole`. Every admin operation is also checked on the server.
Roles: `super_admin` (everything, roles, settings), `ops_admin` (inventory, schedules, refunds, coupons, content,
delays), `support` (read bookings and users, support tickets, booking cancellation review).
