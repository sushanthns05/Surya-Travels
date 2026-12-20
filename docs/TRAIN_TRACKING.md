# Train Tracking & Provider Integration

## Provider Interface
`functions/src/tracking/train.provider.ts` defines `TrainTrackingProvider`:
- `searchTrains(query)`
- `getTrainSchedule(trainNumber, journeyDate)`
- `getLiveStatus(trainNumber, journeyDate, now)`
- `getRoute(trainNumber)`
- `getStationStatus(trainNumber, journeyDate, stationCode, now)`
- `getEstimatedArrival(trainNumber, journeyDate, now)`

## Switching to a Licensed Provider
No frontend changes are required. Set on **Render**:
- `TRAIN_TRACKING_PROVIDER=authorized`
- `TRAIN_TRACKING_API_BASE_URL=<licensed provider base URL>`
- `TRAIN_TRACKING_API_KEY=<provider secret key>`

Surya Travels does **not** scrape NTES or Where is my Train. When credentials are missing, `DemoTrainTrackingProvider` runs with explicit `DEMO MODE` badges and timetable-based estimated positions (`SECTION_ESTIMATE` / `STATION_ESTIMATE`).


## Live GPS from the train

Surya trains carry a crew phone (a user with the `driver` role, or any admin) signed in at `/driver/tracking`, **Train** tab. It sends the phone's GPS every 5 seconds to:

`POST /api/tracking/trains/location` — body `{ trainNumber, startDate, latitude, longitude, speed?, heading?, accuracy?, timestamp? }` (speed in km/h). Customers are refused.

The server (`functions/src/tracking/train.gps.ts`):

- rejects fixes older than the last one, from the future, or worse than ±1.5 km;
- drops impossible jumps (over 220 km/h between two fixes) unless the fix is very accurate;
- works out speed from the last two fixes when the phone gives none;
- stores the latest fix in `trainGps/{trainId}_{startDate}` and every fix in `trainGpsHistory`.

The tracking provider then places the fix on the line (the nearest point between two stations, within 30 km of the route) and from it gives:

| Shown to customers | From |
| --- | --- |
| Map position | the GPS fix itself |
| Speed (km/h) | GPS speed; 0 at a station |
| Section, km covered, km to next station | the fix placed on the line |
| Delay | GPS time minus the scheduled time at that point of the line |
| Expected times at every stop ahead | schedule + that delay |

A fix counts while it is under 3 minutes old. After that the page goes back to the timetable estimate and says when GPS was last received. Without GPS the speed shown is the timetable average for the current section, labelled as such.

## Delay reasons

Operations record a delay in **Admin → Schedules → Running delay** with a reason (track change, signal problem, crossing, ghat section, late start, weather …, see `TRAIN_DELAY_REASONS` / `BUS_DELAY_REASONS` in `functions/src/shared/tracking.ts`). A reason is required for any delay above 0. Each report is also kept in `trainRunEvents`, so the tracking page shows a timeline of delay updates. Open tracking pages receive the change over Socket.IO straight away.

When GPS shows a delay that operations have not explained yet, the page says so rather than inventing a reason.

## Speed without GPS

Without GPS the speed is an estimate from the timetable (`sectionMotion` in `functions/src/shared/tracking.ts`, used by both the server and the page). In each section the train speeds up for about 3 minutes after leaving a station, cruises with gentle rises and dips, and brakes for about 3 minutes before the next stop. Ghats (a long section with a timetable average under 50 km/h, e.g. Sakleshpur–Subrahmanya Road) take 4 minutes to speed up and slow down, run slower, and vary more. The curve is built so the train covers the section's exact distance in its exact timetabled (or delay-adjusted) time. The page works out position, speed and next station every second from the stop times, so the train leaves a halt on time and its speed changes as it enters a new section without waiting for the server. It is always labelled "Estimated speed (timetable)"; with crew GPS on board the real speed is shown instead and every new fix reaches the page over Socket.IO.
