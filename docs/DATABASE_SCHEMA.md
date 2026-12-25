# Database schema

Firestore **`(default)`** database of project `surya-4f39a`. Times are epoch milliseconds or server timestamps;
dates are `YYYY-MM-DD` in IST; amounts are integer **paise**.

| Collection | Key | Contents | Client access |
| --- | --- | --- | --- |
| `users/{uid}` | Auth uid | name, phone, email, role mirror, blocked flag, timestamps | owner read/limited update; admin read |
| `users/{uid}/savedPassengers/{id}` | auto | master list (up to 20): name, date of birth or age, gender, relationship, berth preference, nationality, photo ID type and last 4 characters | owner |
| `users/{uid}/notifications/{id}` | auto | type, title, body, link, read | owner read, mark read |
| `trains/{trainId}` | `st-<number>` | number, name, type, stops[] (code, arrival, departure, day, distanceKm), runningDays, classes, fares, quotas, serviceStartDate, active, provider | public read |
| `buses/{busId}` | `st-bus-<from>-<to>-<HHMM>` | operator, fleetNo, AC/seat type, layoutKey, cities, times, boarding/dropping points, fares by seat category, ladies seats, amenities, runningDays, serviceStartDate, active | public read |
| `operators/{id}` | `st-op-*` | Surya service lines (Premium, Sleeper Line, Express, CityLink, Coastal) | public read |
| `routes/{id}` | `st-route-*` | train corridors and bus routes: stops, distance, duration | public read |
| `schedules/{id}` | `<entity>_<date>` | per-date status (open/closed/cancelled), capacity or fare overrides | admin read |
| `trainInventory/{id}` | `<trainId>_<startDate>_<class>[_TQ]` | quota, capacity, confirmed/RAC/WL counters, free berths, `sold` (berth and stations of each confirmed passenger), `quotaHeld` / `quotaSold` (berths kept for and sold in other quotas) | admin read |
| `busInventory/{id}` | `<busId>_<date>` | booked and held seat maps | admin read |
| `seatHolds/{id}` | auto | uid, bus, date, seats, expiresAt, status | owner read |
| `trainRunStatus/{id}` | `<trainId>_<startDate>` | delayMinutes, fromStation, note, cancelled, reportedBy/At, `alertedMinutes` (last delay passengers were told about) | admin read |
| `busRunStatus/{id}` | `<busId>_<date>` | delayMinutes, fromPointId, note, reportedBy/At | admin read |
| `bookings/{id}` | auto | uid, reference (ST…), mode, journey (incl. quota, Tatkal charge, `boardAt` after a boarding change, `currentBooking`), passengers + allocation, contact, fare breakdown (`concessions` lists what each passenger got; `discountPaise` includes them), `alternateOk` (agreed to move to another train), `movedFrom` (the train the ticket was on before), status, paymentStatus, payment, cancellation, partialCancellations, refund, transfer, claim (latest refund claim) and claimCount, idProof (type and last 4 characters only), berthRule, idempotencyKey, paymentMode | owner read |
| `payments/{id}` | provider payment id | uid, bookingId, provider, orderId, amount, status, verifiedAt | owner read; ops admin |
| `refunds/{id}` | auto | bookingId, uid, amount, status (PENDING / PROCESSING / SUCCESSFUL / FAILED), provider ref, history | owner read |
| `mealItems/{id}` | auto | name, description, veg, price, stations, trainIds (empty = all), active | server only |
| `mealOrders/{id}` | `<bookingId>_<station>` | uid, train, station, due time, seats, items and prices, total, `PAY_ON_DELIVERY`, status (ORDERED / DELIVERED / NOT_DELIVERED / CANCELLED) | server only |
| `pushTokens/{id}` | hash of the token | uid, token, platform, language | server only |
| `refundClaims/{id}` | auto | bookingId, uid, reason, passengers, details, what Surya's records showed, suggested and largest refund, status (PENDING / APPROVED / REJECTED / WITHDRAWN / CLOSED), decision | server only |
| `coupons/{code}` | code | type (flat/percent), value, max discount, min amount, validity, usage limits, active | admin read |
| `couponUsage/{id}` | `<code>_<uid>` | per-user redemption counts | ops admin read |
| `cancellationAudit/{id}` | auto | booking, actor, reason, refund quote | admin read |
| `supportTickets/{id}` | auto | uid, subject, message, status, replies | owner create/read |
| `announcements/{id}`, `faqs/{id}` | auto | CMS content | public read |
| `appSettings/public` | — | contact, support, policies, banner | public read |
| `waitlistStats/{id}` | `<trainId>_<class>` and `all_<class>` | `wl`: for each waitlist position at booking, how many passengers were confirmed, got RAC, and in all when charts were prepared. No personal data | server only |
| `appSettings/operations` | — | fees, GST, hold minutes, cancellation slabs, booking window, booking rules (incl. `meals`, `mealCutoffMinutes`, `mealMaxPerPassenger`, `pushAlerts`, `delayAlertMinutes`), concessions | admin read |
| `appSettings/quotas` | — | quotas on or off, berths per class, Premium Tatkal fare range | server only |
| `adminAuditLogs/{id}` | auto | actor uid/role, action, entity, before/after, at | ops admin read; never writable |
| `flightBookings/{id}` | auto | uid, reference (`STF-…`), status (AWAITING_PAYMENT / PAYMENT_REVIEW / PAYMENT_RECEIVED / ORDERING / CONFIRMED / NEEDS_REVIEW / FAILED / EXPIRED / CANCELLED), paymentStatus, the offer as bought, passengers (name, type, masked document only), contact, services, fare in paise with the exchange rate used, `payment`, `orderAttempt`, `order` (supplier order id, airline PNR, ticketed, live), `cancelQuote`, `cancelRequest`, `refund`, `review`, `told` (last travel-day news sent) | server only |
| `flightVault/{id}` | `<bookingId>` or auto | uid, kind, `sealed`: passenger and passport details encrypted with AES-256-GCM under `FLIGHT_DATA_KEY`, tied to that record. Never returned in full | server only |
| `flightNotices/{id}` | auto | bookingId, reference, news, email result, at | server only |
| `flightWebhookEvents/{id}` | supplier event key | type, orderId, result, createdAt. Makes each event count once | server only |
| `flightApiUsage/{id}` | `<provider>_<date>` | calls, errors, estimated cost, calls by operation | server only |
| `flightReference/{id}` | `current`, `<builtAt>_airports_<n>`, `<builtAt>_airlines_<n>` | airport and airline directory after an admin import (until then the copy shipped with the server is used) | server only |
| `appSettings/flights` | — | sales open or closed, exchange rates with the time each was set, margin, service fee | server only |
| `suryaFlights/{number}` | flight number | Surya Airlines timetable: airports, times, days, dates, cabins with seats and fares, refund rule, on sale or not | server only |
| `suryaDepartures/{id}` | `<number>_<date>` | seats held while paying and seats sold, by cabin; steps reported by staff with their times, delay, gates, last position, cancellation | server only |
| `suryaOrders/{id}` | booking id | PNR, ticket numbers, seats, amounts, free cancellation time, cancellation | server only |
| `suryaTracks/{id}` | `<number>_<date>` | reported positions, at most one a minute | server only |
| `rateLimits/{id}` | key | window counters (server only) | none |

Flight payments and refunds use the same `payments` and `refunds` collections, with `mode: "flight"`.

All writes go through Cloud Functions (Admin SDK); the only direct client writes are profile fields, saved passengers,
marking notifications read and creating support tickets, each constrained by the rules.

Indexes: see `firestore.indexes.json` (bookings by uid + createdAt, by status + journey date, refunds by status, etc.).
