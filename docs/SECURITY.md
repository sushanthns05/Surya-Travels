# Security

## Principles

- **Server is the authority.** Fares, discounts, availability, seat locks, payment status, booking ownership and roles
  are decided only inside Cloud Functions. The client never sends an authoritative amount.
- **Least privilege rules.** `firestore.rules` denies all client writes except profile fields, saved passengers,
  notification read flags and support-ticket creation. Each is limited to the owner and to whitelisted keys.
- **Database.** Surya Travels uses the project's `(default)` Firestore database. Its rules deny every path they do not
  name, so any other app sharing that database needs its own `match` blocks added to `firestore.rules`.

## Threats and controls

| Threat | Control |
| --- | --- |
| Unauthorised access / IDOR | Rules: `resource.data.uid == request.auth.uid` for bookings, payments, refunds, holds and tickets; functions re-check ownership on every booking op |
| Privilege escalation | Roles live in the `stRole` custom claim, set only by `setUserRole` (Super Admin) or the one-time bootstrap; the `users` doc `role` field cannot be changed by its owner |
| Booking or payment tampering | No client writes to `bookings` or `payments`; Razorpay HMAC signature and webhook signature verified; amount re-checked in `finalizeBooking` |
| Duplicate submissions | Idempotency keys on holds, bookings and payments; finalisation is idempotent per payment id |
| Seat race conditions | Holds and inventory updated in Firestore transactions; the emulator test runs two concurrent holds on the same seat and asserts exactly one wins |
| Coupon abuse | Validated server-side: validity, minimum amount, global and per-user limits counted in a transaction |
| Excessive requests | Per-operation rate limits (`rateLimits` collection); App Check can be enforced with `ENFORCE_APP_CHECK=true` |
| Blocked accounts | `stBlocked` claim checked by the dispatcher and the rules |
| Secrets exposure | Razorpay secret and webhook secret in Secret Manager; no service-account JSON in the repo (`.gitignore`); only public Firebase web config in `VITE_` variables |
| Sensitive logging | Errors are logged without passenger details; customers receive generic messages |
| Passport data | Encrypted with AES-256-GCM in `flightVault` under `FLIGHT_DATA_KEY`, tied to its record; pages, admin screens, logs and emails get the last three characters only; sent in full only to the airline supplier |
| Flight confirmed without an airline | Confirmation is written only from a supplier order that carries this booking's id, a PNR and the right mode. No admin action can set it; a test payment cannot reach a live supplier |
| Paid twice, ordered twice | One payment record per payment id; ordering starts inside a transaction; an unclear answer is looked up, never sent again |
| Surya Airlines seats sold twice | Holding, selling and freeing seats is one database transaction on the departure record; the price is read from the timetable, never from the browser |
| False aircraft positions | Only operations staff can report them; readings the aircraft could not have reached are refused; every position shows its time and source |
| Forged supplier messages | `X-Duffel-Signature` checked in constant time; the order is then read from Duffel |
| Runaway tracking cost | Shared cache, one call for many viewers, per-visitor limits, and a daily spending limit (`FLIGHTAWARE_DAILY_BUDGET_USD`) |
| Admin audit | `adminAuditLogs` written by the server for every admin mutation (before/after), readable by ops admins, never writable |
| Clickjacking / XSS | Hosting headers: `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`; React escaping; no `dangerouslySetInnerHTML` with user content |

## Admin access lifecycle

1. The first Super Admin is claimed once by a verified email listed in `BOOTSTRAP_ADMIN_EMAILS` (owner-controlled,
   git-ignored). The bootstrap refuses once any Super Admin exists.
2. Super Admins grant or revoke roles in Admin → Users. Claims are merged into existing project claims.
3. Users must sign out and back in (or their token refreshes within an hour) for a role change to take effect.
   The server checks the claim on every call.

## Tests

`tests/rules/firestore.rules.test.ts` covers anonymous access, cross-customer reads, role self-assignment, direct
payment/booking/inventory writes and audit-log tampering. `functions/src/__tests__/booking.integration.test.ts` covers
authorization on admin operations, ownership, idempotency, concurrent seat holds, payment signature failures and amount
mismatches.

## Known limits

- App Check is supported but not enforced until a reCAPTCHA Enterprise key is configured.
- Email notifications are disabled until a provider (e.g. the Trigger Email extension) is set up.
