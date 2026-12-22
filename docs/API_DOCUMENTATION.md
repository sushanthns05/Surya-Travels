# API documentation

All endpoints are Firebase **callable** functions in `asia-south1`. Call them with
`httpsCallable(functions, "<fn>")({ op, data })`; the web client wraps this in `src/services/api.ts`.

Errors are `HttpsError` with codes `invalid-argument`, `unauthenticated`, `permission-denied`, `not-found`,
`failed-precondition`, `resource-exhausted` (rate limit), `already-exists` and `internal`. Messages are safe to show to
customers, and stack traces are never returned.

Roles: **SUPER** = super_admin · **OPS** = super_admin, ops_admin · **ALL_ADMINS** = OPS + support.

## `publicApi` — no sign-in required

| op | input | returns |
| --- | --- | --- |
| `searchTrains` | `{from, to, date}` (station code or `city:<id>`) | `{results: TrainSearchResult[], simulated}` with class availability and Tatkal |
| `getTrainDetails` | `{trainId, date?, from?, to?}` | train, stops, class fares and availability |
| `getTrainAvailability` | `{trainId, date, from, to, classCode, quota?}` | availability for one class |
| `searchBuses` | `{fromCityId, toCityId, date}` | `{results: BusSearchResult[], simulated}` |
| `getBusDetails` | `{busId, date}` | bus + points + fares |
| `getBusSeatAvailability` | `{busId, date}` | layout, booked/held/ladies seats, fares |
| `getTrainRunningStatus` | `{trainId, startDate?}` | `{service, startDate, runsOnDate, cancelled, delay, stops[], serverNow}` |
| `findTrains` | `{q}` (number or name) | matching trains |
| `getBusRunningStatus` | `{busId, date?}` | same shape as trains, with stops = boarding + dropping points |
| `findBuses` | `{q}` (fleet number or city) | matching buses |
| `lookupBooking` | `{reference, contact}` (email or phone on the booking) | status summary without passenger details |
| `lookupRailPnr` | `{pnr}` | `failed-precondition` until an authorised railway provider is configured |
| `getConfig` | `{}` | payment mode, Razorpay key id, fees, hold minutes, `booking.requireIdProof` |

## `customerApi` — signed in

| op | input | notes |
| --- | --- | --- |
| `createUserProfile` | `{name, phone}` | Idempotent; called after registration |
| `holdBusSeats` | `{busId, date, seats[], idempotencyKey}` | Transactional; fails if any seat is held or booked |
| `releaseSeatHold` | `{holdId}` | Owner only |
| `quoteBooking` | train `{mode:"train", trainId, date, from, to, classCode, quota?, passengers, couponCode?}` or bus `{mode:"bus", holdId, couponCode?}` | Server fare breakdown |
| `validateCoupon` | `{code, mode, amountPaise}` | Eligibility only |
| `createBooking` | quote input + `passengers`, `contact`, `idempotencyKey`, `idProof {type, last4}`, `berthRule?` (train), `quotedTotalPaise` (required for quota `PT`) | Creates `PENDING_PAYMENT`; re-prices; checks start date, Tatkal window, passenger limits |
| `quoteCancellation` | `{bookingId, passengers?}` | Refund quote from configured slabs, per passenger (confirmed Tatkal and Premium Tatkal = 0, RAC/WL = clerkage only) |
| `cancelBooking` | `{bookingId, reason, passengers?}` | `passengers` (positions from 0) cancels part of a train ticket. Releases inventory, creates a refund record, writes an audit entry |
| `checkRefundStatus` | `{refundId}` | Owner only |
| `bootstrapSuperAdmin` | `{}` | Only while no Super Admin exists, only for a verified email in `BOOTSTRAP_ADMIN_EMAILS` |
| `verifyAdminAccess` | `{}` | Returns the caller's role |

## `paymentApi` — signed in

| op | input | notes |
| --- | --- | --- |
| `createPaymentOrder` | `{bookingId}` | Razorpay order for the server-computed amount, or a test-payment order when `PAYMENT_MODE=demo` |
| `verifyPayment` | `{bookingId, razorpay_order_id, razorpay_payment_id, razorpay_signature}` | HMAC check, then `finalizeBooking` |
| `completeDemoPayment` | `{bookingId, outcome: "success"\|"failure"}` | Disabled unless test payments are enabled and the mode is `demo` |

## `adminApi`

| op | access | purpose |
| --- | --- | --- |
| `getAdminAnalytics` | ALL_ADMINS | KPIs and daily series |
| `upsertTrain`, `upsertBus`, `upsertOperator`, `upsertRoute` | OPS | Create or edit timetable entities (audit-logged) |
| `setEntityActive`, `deleteEntity` | OPS | Enable/disable; delete only when no bookings reference the entity |
| `manageSchedule` | OPS | Open/close/cancel a date, capacity and fare overrides |
| `listSchedules`, `getSeatInventory`, `getTrainInventory` | ALL_ADMINS | Inventory views |
| `reportTrainDelay` | OPS | `{trainId, startDate, delayMinutes 0–1440, fromStation, note?}` → live status |
| `reportBusDelay` | OPS | `{busId, date, delayMinutes, fromPointId, note?}` → live status |
| `upsertCoupon`, `upsertAnnouncement`, `upsertFaq`, `updatePublicSettings` | OPS | Coupons and content |
| `updateOperationsSettings` | SUPER | Fees, GST, holds, cancellation slabs, booking rules (photo ID, segment-wise berths) |
| `getQuotaSettings` | ALL_ADMINS | Quotas (Premium Tatkal, Ladies, Senior Citizen, Disability, Duty Pass, Emergency), berths per class and fare range |
| `updateQuotaSettings` | SUPER | Saves them and updates upcoming runs; returns `{settings, runs, confirmed, failed}` |
| `checkBerthRecords` | SUPER | Trial run comparing berth records with the bookings; changes nothing |
| `getOperationsSettings` | ALL_ADMINS | |
| `adminQuoteCancellation` | ALL_ADMINS | Review |
| `adminCancelBooking` | OPS | Cancel on behalf of a customer |
| `updateRefund` | OPS | `initiate` (Razorpay refund in live mode), `mark_successful`, `mark_failed` |
| `setUserRole` | SUPER | Grant or revoke `stRole` (merged into existing claims) |
| `setUserDisabled` | OPS | Block or unblock a customer |
| `updateSupportTicket` | ALL_ADMINS | Reply or change status |
| `seedDemoCatalog` | SUPER | `{confirm: "LOAD_TIMETABLE"}` — inserts the Surya timetable, never overwrites |

## HTTP and scheduled

- `razorpayWebhook` (POST) verifies `X-Razorpay-Signature` with `RAZORPAY_WEBHOOK_SECRET` and handles
  `payment.captured`, `payment.failed`, `refund.processed` and `refund.failed` idempotently.
- `releaseExpiredSeatHolds` runs every 5 minutes (IST) and releases expired holds and unpaid bookings.
