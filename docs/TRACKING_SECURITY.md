# Tracking Security & Privacy

- All privileged REST endpoints verify Firebase ID tokens on Render.
- GPS ingestion checks driver/admin role, vehicle assignment (`assignedBusId`), session ownership, coordinate ranges, and timestamp skew.
- Customers cannot directly write `busTracking`, `trainTracking`, `trackingSessions`, or history collections (`allow write: if false;` in `firestore.rules`).
- Socket.IO requires verified admin role to join `admin:fleet`.
- Public share tokens are unguessable 18-byte random values, time-limited, revocable, and exclude private driver/passenger details.
- Provider API keys and Firebase service account credentials live exclusively in Render environment variables.
- Session start/pause/resume/end actions write to `adminAuditLogs`.

