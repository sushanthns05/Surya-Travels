import { setCustomStations, type Station } from "@shared";
import { publicApi } from "./api";

let pending: Promise<void> | null = null;

/**
 * Loads stations that admins added (beyond the built-in list) into the shared station registry, so station
 * search, labels and pickers include them. Failures are ignored: the built-in stations always work.
 */
export function loadCustomStations(force = false): Promise<void> {
  if (pending && !force) return pending;
  pending = publicApi<{ stations: Station[] }>("listCustomStations")
    .then((r) => setCustomStations(r.stations))
    .catch(() => undefined);
  return pending;
}
