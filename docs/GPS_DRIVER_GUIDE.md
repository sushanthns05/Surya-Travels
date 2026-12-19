# Driver GPS Portal Guide

1. Sign in at `/driver/tracking` with an authorized driver (`users/{uid}.role === "driver"`) or admin account.
2. Confirm the assigned Bus ID and Trip ID (date).
3. Click **Start Live Tracking** and grant browser location permission.
4. Keep the screen awake/open during the trip — GPS coordinates are throttled (~7s) and sent to `POST /api/tracking/buses/location`.
5. Use **Pause**, **Resume**, or **End Journey** to manage session state.

## Mobile Browser Limitation
Web browsers may suspend `navigator.geolocation.watchPosition()` when locked or backgrounded. For reliable continuous background GPS, build a native Android driver client that posts to the same `POST /api/tracking/buses/location` endpoint with a Firebase ID token.

