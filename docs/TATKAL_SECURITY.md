# Tatkal security

- **Server decides everything.** The booking window, quota, limits, fare, Tatkal charge, berth and seat choice and
  the payment deadline are all computed on the server from stored data and the server's clock. Request fields
  for price or availability do not exist, and unknown fields are rejected by the Zod schemas.
- **Atomic allocation.** Each allocation is a single transaction over the inventory document. The berth or seat
  and the counters are written together, so the same seat can never be allocated twice (see the tests).
- **No customer writes to inventory.** Firestore rules deny all client access to `trainInventory`,
  `busInventory`, `seatHolds`, `tatkalBookingEvents` and settings. The website's data proxy (`dataWrite`)
  only allows a customer's own profile and support data. Customers cannot change booking status or payment
  status, or mark a booking paid.
- **Payments.** A booking is confirmed only after a server-verified Razorpay signature or webhook (HMAC with the
  server-held secret), or an admin approving a UPI transfer. Duplicate callbacks are idempotent: the second
  one reports `alreadyProcessed` and changes nothing. An expired, unpaid booking is released by an idempotent job
  that never touches a paid booking.
- **Abuse limits.** Per-customer and per-IP rate limits apply to every operation (Tatkal reserve: 10 per minute).
  Each booking has an idempotency key; a Tatkal booking is limited to 4 passengers, and each customer can hold one
  bus Tatkal reservation per trip. A customer can't take more Tatkal seats by retrying or opening tabs.
- **Roles.** Changing the rules needs `super_admin`. Per-train/bus overrides and per-run quota changes need
  `super_admin` or `ops_admin` and a reason. Monitoring is open to every admin role. Every change is in the
  audit log.
- **Privacy.** Socket.IO broadcasts carry counts and seat numbers only. Booking events go only to the owner's
  private room, which a verified ID token is needed to join.
- **Railway inventory.** Only Surya Travels' own trains are sold. No Indian Railways availability or PNR is
  shown or invented.
