# Bus Live Tracking & ETA

## Freshness Classification
Configurable via Render env vars:
- `FRESH` — updated within `GPS_FRESH_SECONDS` (default 30s)
- `DELAYED` — 30s to `GPS_DELAYED_SECONDS` (default 120s)
- `STALE` — older than 120s
- `OFFLINE` — no recent location or trip ended

## ETA Calculation
`functions/src/tracking/eta.service.ts` computes remaining distance along the ordered route polyline (stops + waypoints) and divides by recent valid vehicle speed (falling back conservatively to 45 km/h with `LOW` confidence when stationary/unknown).

## Journey Sharing
Authenticated users can generate a random 18-byte `base64url` share token (`/track/share/:shareToken`) with expiry (default 24h) and revocation (`DELETE /api/tracking/share/:token`). Private driver and passenger fields are excluded.

