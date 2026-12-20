import { setCustomStations, type Station } from "@shared";
import { publicApi } from "./api";

let pending: Promise<void> | null = null;
let loadedAt = 0;
/** Stations an admin adds show up in open tabs within this time (and immediately on a new page load). */
const REFRESH_MS = 2 * 60_000;

/**
 * Loads stations that admins added (beyond the built-in list) into the shared station registry, so station
 * search, labels and pickers include them. Failures are ignored: the built-in stations always work.
 */
export function loadCustomStations(force = false): Promise<void> {
  if (pending && !force && Date.now() - loadedAt < REFRESH_MS) return pending;
  loadedAt = Date.now();
  pending = publicApi<{ stations: Station[] }>("listCustomStations")
    .then((r) => setCustomStations(r.stations))
    .catch(() => undefined);
  return pending;
}
