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
| `searchTrains` | `{from, to, date}` (station code or `city:<id>`) | `{results: TrainSearchResult[], connections, simulated}` with class availability and Tatkal. `connections` (journeys with one change) is filled only when there is no direct train |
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
| `vacantBerths` | `{trainId, startDate, classCode?}` | Berths nobody holds, by coach, once the chart is prepared; never anything about passengers |
| `availabilityCalendar` | `{trainId, from, to, classCode, start?}` | 30 days of General availability and adult fare for one class |
| `findAlternatives` | `{from, to, date, trainId?, classCode?, passengers?}` | Up to 4 trains and 3 buses with confirmed seats; `trainId` is left out of the answer |
| `getCoachPosition` | `{trainId, station?}` | Coaches from the engine back at that station; `confirmed` is false when no order has been set |
| `getConfig` | `{}` | payment mode, Razorpay key id, fees, hold minutes, `booking` (photo ID, which changes after booking are allowed, moving to another train), `concessions` |

## `customerApi` — signed in

| op | input | notes |
| --- | --- | --- |
| `createUserProfile` | `{name, phone}` | Idempotent; called after registration |
| `holdBusSeats` | `{busId, date, seats[], idempotencyKey}` | Transactional; fails if any seat is held or booked |
| `releaseSeatHold` | `{holdId}` | Owner only |
| `quoteBooking` | train `{mode:"train", trainId, date, from, to, classCode, quota?, passengers, couponCode?}` or bus `{mode:"bus", holdId, couponCode?}` | Server fare breakdown. `passengers[].gender` is needed for the women's concession |
| `validateCoupon` | `{code, mode, amountPaise}` | Eligibility only |
| `createBooking` | quote input + `passengers`, `contact`, `idempotencyKey`, `idProof {type, last4}`, `berthRule?` (train), `alternateOk?` (train, General: agrees to move to another train), `quotedTotalPaise` (required for quota `PT`) | Creates `PENDING_PAYMENT`; re-prices; checks start date, Tatkal window, passenger limits |
| `quoteCancellation` | `{bookingId, passengers?}` | Refund quote from configured slabs, per passenger (confirmed Tatkal and Premium Tatkal = 0, RAC/WL = clerkage only) |
| `cancelBooking` | `{bookingId, reason, passengers?}` | `passengers` (positions from 0) cancels part of a train ticket. Releases inventory, creates a refund record, writes an audit entry |
| `getBoardingOptions` | `{bookingId}` | Stations the ticket can board at, or why it can't be changed |
| `changeBoarding` | `{bookingId, station}` | Until the chart. Fare, berth and refund times don't change |
| `setAlternateConsent` | `{bookingId, agree}` | Agree, or not, to move to another train if still waitlisted. Until the chart |
| `transferTicket` | `{bookingId, passengers: [{index, name, age, gender, relation}], idProof?, declaration: true}` | Once per ticket, confirmed passengers only, until 24 hours before departure |
| `getClaimOptions` | `{bookingId}` | Which refund claims can be made now, and why not the others |
| `getMealOptions` | `{bookingId}` | Stations, menu, cut-off times and orders for the ticket |
| `placeMealOrder` | `{bookingId, station, items: [{id, qty}]}` | One order per ticket and station; ordering again replaces it. Prices come from the server. Pay on delivery |
| `cancelMealOrder` | `{bookingId, station}` | Until orders close |
| `savePushToken` | `{token, platform: web or android, lang}` | Alerts on for this device |
| `removePushToken` | `{token}` | Alerts off for this device |
| `fileRefundClaim` | `{bookingId, reason, passengers?, details}` | `TRAIN_CANCELLED`, `LONG_DELAY` or `NOT_TRAVELLED`; checked against Surya's records |
| `withdrawRefundClaim` | `{bookingId}` | Only while the claim is undecided |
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
| `getCoachOrder` (ALL_ADMINS), `setCoachOrder` | OPS | `{trainId, order[], reversesAt[]}`; every coach that can be booked must be in the order. An empty order brings back the usual one |
| `listMealItems`, `listMealOrders` | ALL_ADMINS | Menu, and the orders to deliver by date, train and station |
| `upsertMealItem`, `updateMealOrder` | OPS | Change the menu; mark an order delivered, not delivered or cancelled |
| `reportTrainDelay` | OPS | `{trainId, startDate, delayMinutes 0–1440, fromStation, note?}` → live status |
| `reportBusDelay` | OPS | `{busId, date, delayMinutes, fromPointId, note?}` → live status |
| `upsertCoupon`, `upsertAnnouncement`, `upsertFaq`, `updatePublicSettings` | OPS | Coupons and content |
| `updateOperationsSettings` | SUPER | Fees, GST, holds, cancellation slabs, booking rules (photo ID, segment-wise berths, changes after booking, current booking, refund claims, moving to another train, one-change journeys, waitlist chance) and concessions |
| `listRefundClaims` | ALL_ADMINS | `{status}`; waiting claims oldest first |
| `decideRefundClaim` | OPS | `{claimId, decision: approve or reject, amountPaise?, note?}`. Approving cancels those passengers and opens a refund, never above what was paid; rejecting needs a note |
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

## Flights

Same `{op, data}` calls as above. Amounts are integer paise; `offerId` and `id` are strings.

| Function | op | access | input | returns |
| --- | --- | --- | --- | --- |
| `publicApi` | `flightConfig` | public | — | what is connected (booking, tracking, map); set-up steps for staff only |
| | `searchAirports`, `getAirports`, `listAirports`, `listAirlines` | public | `{q}` · `{codes}` · `{country?, text?, page?}` · `{text?}` | directory entries with source and update time |
| | `searchFlights` | public | `{slices[{from, to, date}], adults, childAges[], infants, cabin, maxStops?}` | current offers, with rupee totals; Surya trips may have up to two changes on one ticket; with no offers, `otherDates` lists the nearest dates that have seats; 120 a minute per caller, and an outside airline is asked at most 20 times in 10 minutes |
| | `getFlightOffer` | public | `{offerId}` | the offer read again from the airline |
| | `trackFlight`, `trackFlightDetail` | public | `{flight}` · `{id}` | flights with status, position, time measured, source, `stale` |
| | `flightsInAir`, `flightBoard`, `flightsOnRoute`, `aircraftType` | public | `{airline?, airport?, box?}` · `{airport, kind, airline?}` · `{from, to}` · `{code}` | live lists and boards |
| `customerApi` | `createFlightBooking` | signed in | `{offerId, passengers[], contact, services[], acceptedTotalPaise, idempotencyKey, emailUpdates}` | `{id}`; the price is recomputed and must match |
| | `listFlightBookings`, `getFlightBooking` | owner | — · `{id}` | bookings with masked documents |
| | `quoteFlightCancellation`, `cancelFlightBooking` | owner | `{id}` · `{id, quoteId}` | the airline's refund, then the cancellation |
| | `listFlightTravellers`, `saveFlightTraveller`, `deleteFlightTraveller` | owner | saved traveller | masked passport only |
| `paymentApi` | `createFlightPaymentOrder`, `verifyFlightPayment`, `submitFlightUpi` | owner | `{id, …}` | payment state |
| | `completeFlightTestPayment` | owner | `{id, outcome}` | local emulators only |
| `adminApi` | `getAviationOverview`, `listAviationBookings`, `getAviationBooking`, `listAviationPassengers`, `getAviationReport`, `getAviationLog`, `getAviationUsage` | ALL_ADMINS | filters | read only |
| | `listAviationMoney`, `reviewFlightUpi`, `quoteAviationCancellation`, `cancelAviationBooking` | OPS | `{id, …}` | payments, UPI check, cancellation |
| | `resolveFlightBooking` | OPS | `{id, action: "sync" \| "refund" \| "settle", amountPaise?, note?}` | asks the airline again, refunds, or settles an airline's own cancellation. There is no action that marks a booking confirmed |
| | `listSuryaFlights`, `listSuryaDepartures` | ALL_ADMINS | — · `{date}` | Surya Airlines timetable; a day's departures with seats sold and held |
| | `saveSuryaFlight` | OPS | `{flight, isNew}` | adds or changes a Surya flight; audited |
| | `loadSuryaDraft` | OPS | `{region, firstDate, lastDate}` | adds one region of the suggested timetable, closed for booking; flights already there are left alone |
| | `openSuryaFlights` | OPS | `{numbers, open}` | opens or closes many flights for booking at once |
| | `updateSuryaDeparture`, `reportSuryaPosition` | OPS | step, delay, gates · `{number, date, lat, lon, altitudeFt, speedKt, heading}` | a position is refused if the aircraft could not have flown there since the last one |
| | `cancelSuryaDeparture` | OPS | `{number, date, reason, confirm: "CANCEL"}` | cancels the departure and refunds its bookings in full |
| | `updateFlightSettings`, `importFlightReference` | SUPER | settings · `{confirm: "IMPORT"}` | audited |

- Surya Airlines flights come through the same search, booking and tracking calls. Their offer ids start with `sa_`.
- `POST /webhooks/duffel` verifies `X-Duffel-Signature` with `DUFFEL_WEBHOOK_SECRET`, then reads the order from Duffel
  itself; nothing in the message is trusted. Repeated events are ignored.
- Every 5 minutes the server expires unpaid flight bookings, looks up orders whose answer was lost, and checks flights
  close to departure when tracking is connected.
