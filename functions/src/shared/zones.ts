/**
 * Countries that changed their clocks recently. A server, phone or browser only knows about a change once its own time
 * zone data is updated, which can take a year, so the new time is given here by naming a zone that has kept it for years.
 * From the IANA time zone database, release 2026f. A line can go once every device in use knows the change.
 */
const CHANGED: Record<string, { from: number; until?: number; as: string }> = {
  // Morocco: GMT all year since 20 September 2026.
  "Africa/Casablanca": { from: Date.UTC(2026, 8, 20, 2), as: "UTC" },
  "Africa/El_Aaiun": { from: Date.UTC(2026, 8, 20, 2), as: "UTC" },
  // Cuba: summer time (GMT-4) kept until 7 November 2027.
  "America/Havana": { from: Date.UTC(2026, 10, 1, 5), until: Date.UTC(2027, 10, 7, 5), as: "America/Puerto_Rico" },
  // Canada: summer time kept for good in British Columbia, Alberta, the Northwest Territories and Manitoba.
  "America/Vancouver": { from: Date.UTC(2026, 10, 1, 9), as: "America/Phoenix" },
  "America/Edmonton": { from: Date.UTC(2026, 10, 1, 8), as: "America/Regina" },
  "America/Yellowknife": { from: Date.UTC(2026, 10, 1, 8), as: "America/Regina" },
  "America/Inuvik": { from: Date.UTC(2026, 10, 1, 8), as: "America/Regina" },
  "America/Winnipeg": { from: Date.UTC(2026, 10, 1, 7), as: "America/Panama" },
};

/** The zone to give to Intl for the clocks of `zone` at that moment. */
export function zoneAt(zone: string, at: number): string {
  const c = CHANGED[zone];
  return c && at >= c.from && (c.until === undefined || at < c.until) ? c.as : zone;
}
