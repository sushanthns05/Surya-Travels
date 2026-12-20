# Tatkal API

Base URL: `https://surya-travels.onrender.com`. Every route goes through the same validation, role checks, rate
limits and audit as the RPC API (`POST /api/{publicApi|customerApi|paymentApi|adminApi}` with `{op, data}`). The
REST paths below are thin aliases of those operations. Authenticated calls send `Authorization: Bearer <Firebase
ID token>`. Responses are `{ data }` or `{ error: { code, message } }`.

`scheduleId` = `train_<trainId>_<startDate>` or `bus_<busId>_<journeyDate>`.

| REST | Operation | Who |
| --- | --- | --- |
| `GET /api/tatkal/search?mode=train&from=SBC&to=MYS&date=YYYY-MM-DD` | `publicApi.tatkalSearch` | anyone |
| `GET /api/tatkal/search?mode=bus&fromCityId=bengaluru&toCityId=mysuru&date=…` | `publicApi.tatkalSearch` | anyone |
| `GET /api/tatkal/availability/:scheduleId` | `publicApi.tatkalAvailability` | anyone |
| `GET /api/tatkal/config/train_<trainId>` or `bus_<busId>` | `publicApi.tatkalConfig` | anyone |
| `POST /api/tatkal/reserve` `{mode:"bus", busId, date, count}` | `customerApi.reserveBusTatkal` | signed in |
| `POST /api/tatkal/reserve` `{trainId, date, from, to, classCode, passengers, contact, idempotencyKey}` | `customerApi.createBooking` (quota TQ) | signed in |
| `POST /api/tatkal/waitlist` (same body as a train reserve) | `customerApi.createBooking`: gets TQWL when the quota is full | signed in |
| `POST /api/tatkal/confirm` `{bookingId, razorpayOrderId, razorpayPaymentId, razorpaySignature}` | `paymentApi.verifyPayment` | owner |
| `POST /api/tatkal/release` `{holdId}` | `customerApi.releaseSeatHold` | owner |
| `GET /api/tatkal/booking/:bookingId` | `publicApi.dataGet` on `bookings/{id}` | owner or staff |
| `GET /api/admin/tatkal/analytics?from=…&to=…` | `adminApi.tatkalAnalytics` | any admin |
| `GET /api/admin/tatkal/monitor?from=…&to=…` | `adminApi.tatkalMonitor` | any admin |
| `POST /api/admin/tatkal/configure` (full settings) | `adminApi.updateTatkalSettings` | super admin |
| `POST /api/admin/tatkal/configure` `{mode, id, override}` | `adminApi.setTatkalOverride` | super / ops admin |
| `POST /api/admin/tatkal/inventory` `{trainId, startDate, classCode, tatkal, reason}` | `adminApi.setTatkalRunQuota` | super / ops admin |

Other admin operations: `getTatkalSettings`, `tatkalInventory {mode,id,date}`.

## Socket.IO

Connect to the base URL (with `auth: { token }` to receive your own booking updates), then emit
`tatkal:watch { runs: [{ mode, id, date }] }` (at most 60 runs; `date` is the train's start date or the bus
journey date). Leave with `tatkal:unwatch`.

| Event | Payload | When |
| --- | --- | --- |
| `tatkal:availability` | `{ mode, id, date, tatkal }` | on watch, and after any change on the run |
| `tatkal:booking-open` / `tatkal:booking-closed` | `{ mode, id, date }` | when the window opens or closes |
| `tatkal:seat-held` / `tatkal:seat-released` | `{ busId, date, seatIds }` | bus seats held or freed (no customer details) |
| `tatkal:sold-out` | `{ mode, id, date }` | no Tatkal place left |
| `tatkal:booking-confirmed` | `{ bookingId, reference }` | to the owner only |
| `tatkal:waitlist-update` | `{ bookingId, reference, changes }` | to the owner only, when RAC/WL moves |
| `booking:updated` | `{ bookingId, status }` | to the owner only |
