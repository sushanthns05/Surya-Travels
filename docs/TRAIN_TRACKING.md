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

