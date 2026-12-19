# Tracking Architecture

The live tracking system extends the existing Surya Travels app without duplicating it.

```
Browser (React + Leaflet + Socket.IO client)
   │  HTTPS REST + WSS Socket.IO (Firebase ID Token)
   ▼
Render Backend (Node.js HTTP + Socket.IO)
   ├── TrainTrackingProvider (Demo / Authorized API Adapter + 25–45s Cache)
   ├── Bus Tracking & GPS Ingestion (validation, ETA, freshness, share tokens)
   └── Firebase Admin SDK → Firestore (busTracking, busTrackingHistory, trackingSessions, trackingSubscriptions)
```

All tracking calculations, GPS validation, provider calls, and privileged operations execute on **Render**. Clients only read public/authorized state and subscribe to trip-specific Socket.IO rooms (`train:{num}:{date}`, `bus:{busId}:{tripId}`, `share:{token}`, `admin:fleet`).

