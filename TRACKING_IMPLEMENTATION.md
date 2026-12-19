# Surya Travels — Live Train & Bus Tracking Implementation

## Architecture
- **Frontend:** React + Vite + TypeScript + Tailwind CSS on **Firebase Hosting** (`https://suryatravels.web.app`).
- **Backend & Real-Time:** Node.js + TypeScript HTTP server + **Socket.IO** on **Render** (`https://surya-travels.onrender.com`).
- **Authentication:** Firebase Authentication (ID tokens verified on Render for REST & Socket.IO privileged rooms).
- **Database:** Cloud Firestore (`suryatravels` database ID — note: ensure this named database is created in Firebase Console before deploying Firestore rules/indexes).
- **Maps:** Leaflet + OpenStreetMap tiles (no API key required).

## Routes Added
- `/tracking` — Unified Live Tracking Hub
- `/tracking/trains` — Train search & autocomplete
- `/tracking/trains/:trainNumber/:journeyDate` — "Where is my Train" live status dashboard, map & route timeline
- `/tracking/buses` — Bus search (fleet number, operator, city, booking reference)
- `/tracking/buses/:busId/:tripId` — Live bus tracking dashboard, Socket.IO stream, ETA & share link
- `/track/share/:shareToken` — Read-only public share link (no private driver/passenger info)
- `/driver/tracking` — Mobile-friendly driver GPS portal (`navigator.geolocation.watchPosition()`)
- `/admin/live-tracking` — Admin live fleet dashboard (`admin:fleet` Socket.IO room)

## Data Modes
- `LIVE` — Verified authorized provider API or authenticated driver GPS stream.
- `DEMO` — Deterministic schedule/timetable estimates or demo GPS sessions (explicitly badged `DEMO MODE`).
- `UNAVAILABLE` — No valid source or missing credentials.

## Backend REST Endpoints
- `GET /api/health`
- `GET /api/tracking/trains/search?q=`
- `GET /api/tracking/trains/:trainNumber/status?date=YYYY-MM-DD`
- `GET /api/tracking/trains/:trainNumber/route`
- `GET /api/tracking/trains/:trainNumber/stations?date=YYYY-MM-DD`
- `GET /api/tracking/buses/search?q=`
- `GET /api/tracking/buses/:busId/location?tripId=`
- `GET /api/tracking/buses/:busId/route`
- `GET /api/tracking/buses/:busId/stops`
- `POST /api/tracking/buses/start` *(auth + driver/admin)*
- `POST /api/tracking/buses/location` *(auth + driver/admin)*
- `POST /api/tracking/buses/pause` *(auth + driver/admin)*
- `POST /api/tracking/buses/resume` *(auth + driver/admin)*
- `POST /api/tracking/buses/end` *(auth + driver/admin)*
- `GET /api/tracking/history/:tripId` *(auth)*
- `POST /api/tracking/share` *(auth)*
- `GET /api/tracking/share/:token` *(public read-only)*
- `DELETE /api/tracking/share/:token` *(auth owner/admin)*
- `GET /api/tracking/admin/fleet` *(admin only)*

## Socket.IO Events
- Client → Server: `tracking:subscribe`, `tracking:unsubscribe`, `tracking:request-update`
- Server → Client: `train:status`, `train:delay`, `bus:location`, `bus:status`, `bus:arrival-estimate`, `tracking:error`

## Documentation Index
- [docs/TRACKING_ARCHITECTURE.md](docs/TRACKING_ARCHITECTURE.md)
- [docs/TRAIN_TRACKING.md](docs/TRAIN_TRACKING.md)
- [docs/BUS_TRACKING.md](docs/BUS_TRACKING.md)
- [docs/GPS_DRIVER_GUIDE.md](docs/GPS_DRIVER_GUIDE.md)
- [docs/TRACKING_API.md](docs/TRACKING_API.md)
- [docs/TRACKING_SECURITY.md](docs/TRACKING_SECURITY.md)
- [docs/TRACKING_DEPLOYMENT.md](docs/TRACKING_DEPLOYMENT.md)

