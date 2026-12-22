# Database schema

Firestore **`(default)`** database of project `surya-4f39a`. Times are epoch milliseconds or server timestamps;
dates are `YYYY-MM-DD` in IST; amounts are integer **paise**.

| Collection | Key | Contents | Client access |
| --- | --- | --- | --- |
| `users/{uid}` | Auth uid | name, phone, email, role mirror, blocked flag, timestamps | owner read/limited update; admin read |
| `users/{uid}/savedPassengers/{id}` | auto | name, age, gender, berth preference | owner |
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
| `rateLimits/{id}` | key | window counters (server only) | none |

All writes go through Cloud Functions (Admin SDK); the only direct client writes are profile fields, saved passengers,
marking notifications read and creating support tickets, each constrained by the rules.

Indexes: see `firestore.indexes.json` (bookings by uid + createdAt, by status + journey date, refunds by status, etc.).
