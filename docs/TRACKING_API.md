# Tracking API & Socket.IO Reference

Base URL: `https://surya-travels.onrender.com`

| Method | Endpoint | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/api/health` | Public | Health & provider info |
| GET | `/api/tracking/trains/search?q=` | Public | Autocomplete search |
| GET | `/api/tracking/trains/:trainNumber/status?date=` | Public | Live/demo train status |
| GET | `/api/tracking/trains/:trainNumber/route` | Public | Route polyline |
| GET | `/api/tracking/trains/:trainNumber/stations?date=` | Public | Station schedule |
| GET | `/api/tracking/buses/search?q=` | Public | Bus search |
| GET | `/api/tracking/buses/:busId/location?tripId=` | Public | Bus live location |
| GET | `/api/tracking/buses/:busId/route` | Public | Bus route polyline |
| GET | `/api/tracking/buses/:busId/stops` | Public | Bus stops |
| POST | `/api/tracking/buses/start` | Driver/Admin | Start session |
| POST | `/api/tracking/buses/location` | Driver/Admin | Ingest validated GPS |
| POST | `/api/tracking/buses/pause` | Driver/Admin | Pause session |
| POST | `/api/tracking/buses/resume` | Driver/Admin | Resume session |
| POST | `/api/tracking/buses/end` | Driver/Admin | End session |
| GET | `/api/tracking/history/:tripId` | Auth | Trip GPS history |
| POST | `/api/tracking/share` | Auth | Create share token |
| GET | `/api/tracking/share/:token` | Public | Resolve share token |
| DELETE | `/api/tracking/share/:token` | Owner/Admin | Revoke share token |
| GET | `/api/tracking/admin/fleet` | Admin | Live fleet overview |

