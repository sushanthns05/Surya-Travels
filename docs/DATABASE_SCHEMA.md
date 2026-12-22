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
| `trainRunStatus/{id}` | `<trainId>_<startDate>` | delayMinutes, fromStation, note, cancelled, reportedBy/At | admin read |
| `busRunStatus/{id}` | `<busId>_<date>` | delayMinutes, fromPointId, note, reportedBy/At | admin read |
| `bookings/{id}` | auto | uid, reference (ST…), mode, journey (incl. quota, Tatkal charge), passengers + allocation, contact, fare breakdown, status, paymentStatus, payment, cancellation, partialCancellations, refund, idProof (type and last 4 characters only), berthRule, idempotencyKey, paymentMode | owner read |
| `payments/{id}` | provider payment id | uid, bookingId, provider, orderId, amount, status, verifiedAt | owner read; ops admin |
| `refunds/{id}` | auto | bookingId, uid, amount, status (PENDING / PROCESSING / SUCCESSFUL / FAILED), provider ref, history | owner read |
| `coupons/{code}` | code | type (flat/percent), value, max discount, min amount, validity, usage limits, active | admin read |
| `couponUsage/{id}` | `<code>_<uid>` | per-user redemption counts | ops admin read |
| `cancellationAudit/{id}` | auto | booking, actor, reason, refund quote | admin read |
| `supportTickets/{id}` | auto | uid, subject, message, status, replies | owner create/read |
| `announcements/{id}`, `faqs/{id}` | auto | CMS content | public read |
| `appSettings/public` | — | contact, support, policies, banner | public read |
| `appSettings/operations` | — | fees, GST, hold minutes, cancellation slabs, booking window, booking rules | admin read |
| `appSettings/quotas` | — | quotas on or off, berths per class, Premium Tatkal fare range | server only |
| `adminAuditLogs/{id}` | auto | actor uid/role, action, entity, before/after, at | ops admin read; never writable |
| `rateLimits/{id}` | key | window counters (server only) | none |

All writes go through Cloud Functions (Admin SDK); the only direct client writes are profile fields, saved passengers,
marking notifications read and creating support tickets, each constrained by the rules.

Indexes: see `firestore.indexes.json` (bookings by uid + createdAt, by status + journey date, refunds by status, etc.).
