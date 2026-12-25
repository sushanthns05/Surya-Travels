import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Bus, CheckCircle2, Navigation, Pause, Play, Square, Train } from "lucide-react";
import { Badge, Button } from "@/components/common/ui";
import { useAuth } from "@/contexts/AuthContext";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { formatTimeIST, todayDateInput, trackingApi } from "@/services/tracking";
import { isNativeApp, watchLocation } from "@/native/platform";

export function DriverTrackingPage() {
  useDocumentTitle("Driver Live GPS Tracking");
  const { user } = useAuth();
  const [vehicle, setVehicle] = useState<"bus" | "train">("bus");
  const [busId, setBusId] = useState("");
  const [trainNumber, setTrainNumber] = useState("");
  const [trainReply, setTrainReply] = useState<Awaited<ReturnType<typeof trackingApi.postTrainLocation>> | null>(null);
  /** Keeps the phone screen on while a trip is being tracked, where the browser allows it. */
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const [tripId, setTripId] = useState(todayDateInput());
  const [status, setStatus] = useState<"IDLE" | "ACTIVE" | "PAUSED" | "COMPLETED">("IDLE");
  const [permission, setPermission] = useState<string>("prompt");
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [coords, setCoords] = useState<{ lat: number; lng: number; speed: number | null } | null>(null);
  const [lastSentAt, setLastSentAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Stops the active GPS watch (browser or native); null when none is running. */
  const stopWatchRef = useRef<(() => void) | null>(null);
  const lastSendRef = useRef<number>(0);
  /** The bus's own id, from the server, for the number the crew typed. */
  const busRef = useRef("");

  useEffect(() => {
    if ("permissions" in navigator) {
      void navigator.permissions
        .query({ name: "geolocation" as PermissionName })
        .then((p) => {
          setPermission(p.state);
          p.onchange = () => setPermission(p.state);
        })
        .catch(() => {});
    }
    return () => {
      stopWatchRef.current?.();
      stopWatchRef.current = null;
      void wakeLockRef.current?.release().catch(() => undefined);
    };
  }, []);

  const keepScreenOn = async () => {
    try {
      const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } };
      if (nav.wakeLock && !wakeLockRef.current) wakeLockRef.current = await nav.wakeLock.request("screen");
    } catch {
      /* not supported or refused: tracking still works while the screen is on */
    }
  };

  const stopWatcher = () => {
    stopWatchRef.current?.();
    stopWatchRef.current = null;
    void wakeLockRef.current?.release().catch(() => undefined);
    wakeLockRef.current = null;
  };

  const startGpsWatcher = async () => {
    stopWatcher();
    stopWatchRef.current = await watchLocation(
      (pos) => {
        const now = Date.now();
        const speedKmh = pos.speed !== null && pos.speed >= 0 ? Math.round(pos.speed * 3.6) : null;
        setCoords({ lat: pos.latitude, lng: pos.longitude, speed: speedKmh });
        setAccuracy(pos.accuracy);
        setPermission("granted");

        // Throttle to every 7 seconds (5 for trains) to conserve battery & data
        if (now - lastSendRef.current < (vehicle === "train" ? 5000 : 7000)) return;
        lastSendRef.current = now;

        if (vehicle === "train") {
          void trackingApi
            .postTrainLocation({
              trainNumber: trainNumber.trim(),
              startDate: tripId,
              latitude: pos.latitude,
              longitude: pos.longitude,
              speed: speedKmh,
              heading: pos.heading ?? null,
              accuracy: pos.accuracy,
              timestamp: now,
            })
            .then((r) => {
              setTrainReply(r);
              setLastSentAt(now);
              setError(r.ignored ? `This fix was not used: ${r.ignored}` : null);
            })
            .catch((e) => setError(e instanceof Error ? e.message : "Failed to send GPS update."));
          return;
        }

        void trackingApi
          .postBusLocation({
            busId: busRef.current,
            tripId,
            latitude: pos.latitude,
            longitude: pos.longitude,
            speed: speedKmh,
            heading: pos.heading ?? null,
            accuracy: pos.accuracy,
            timestamp: now,
          })
          .then(() => {
            setLastSentAt(now);
            setError(null);
          })
          .catch((e) => setError(e instanceof Error ? e.message : "Failed to send GPS update."));
      },
      (message, denied) => {
        setError(message);
        if (denied) setPermission("denied");
      },
    );
  };

  const handleStart = async () => {
    setError(null);
    if (vehicle === "train") {
      if (!/^\d{4,6}$/.test(trainNumber.trim())) return setError("Enter the train number, e.g. 93801.");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tripId)) return setError("Enter the date the train started from its first station (YYYY-MM-DD).");
      setTrainReply(null);
      setStatus("ACTIVE");
      await keepScreenOn();
      await startGpsWatcher();
      return;
    }
    if (!busId.trim()) return setError("Enter the bus number, e.g. ST-B0001.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tripId)) return setError("Enter the date the bus started its trip (YYYY-MM-DD).");
    try {
      busRef.current = (await trackingApi.startBusSession(busId.trim(), tripId)).busId ?? busId.trim();
      await keepScreenOn();
      setStatus("ACTIVE");
      await startGpsWatcher();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start tracking session.");
    }
  };

  const handlePause = async () => {
    setError(null);
    stopWatcher();
    if (vehicle === "train") return setStatus("PAUSED");
    try {
      await trackingApi.updateBusSession("pause", busRef.current, tripId);
      setStatus("PAUSED");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not pause tracking.");
    }
  };

  const handleResume = async () => {
    setError(null);
    if (vehicle === "train") {
      setStatus("ACTIVE");
      await keepScreenOn();
      await startGpsWatcher();
      return;
    }
    try {
      await trackingApi.updateBusSession("resume", busRef.current, tripId);
      setStatus("ACTIVE");
      await startGpsWatcher();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not resume tracking.");
    }
  };

  const handleEnd = async () => {
    setError(null);
    stopWatcher();
    if (vehicle === "train") return setStatus("COMPLETED");
    try {
      await trackingApi.updateBusSession("end", busRef.current, tripId);
      setStatus("COMPLETED");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not end journey.");
    }
  };

  return (
    <div className="container-page py-6 lg:py-10">
      <div className="mx-auto max-w-lg">
        <div className="rounded-2xl border border-line bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="grid size-10 place-items-center rounded-xl bg-navy-900 text-white">
                <Navigation className="size-5" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-navy-900">Crew GPS Tracking</h1>
                <p className="text-xs text-muted">{user?.displayName || user?.email}</p>
              </div>
            </div>
            <Badge tone={status === "ACTIVE" ? "green" : status === "PAUSED" ? "amber" : "neutral"}>{status}</Badge>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-1 rounded-xl bg-canvas p-1" role="tablist" aria-label="Vehicle">
            {(["bus", "train"] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={vehicle === v}
                disabled={status === "ACTIVE" || status === "PAUSED"}
                onClick={() => setVehicle(v)}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-semibold ${vehicle === v ? "bg-white text-navy-900 shadow" : "text-muted"}`}
              >
                {v === "bus" ? <Bus className="size-4" /> : <Train className="size-4" />} {v === "bus" ? "Bus" : "Train"}
              </button>
            ))}
          </div>

          <div className="mt-4 grid gap-3">
            {vehicle === "train" ? (
            <label className="text-xs font-medium text-muted">
              Train number
              <input
                value={trainNumber}
                inputMode="numeric"
                placeholder="e.g. 93801"
                disabled={status === "ACTIVE" || status === "PAUSED"}
                onChange={(e) => setTrainNumber(e.target.value)}
                className="mt-1 w-full rounded-lg border border-line px-3 py-2.5 text-sm text-navy-900 outline-none focus:border-navy-900"
              />
            </label>
            ) : (
            <label className="text-xs font-medium text-muted">
              Bus number
              <input
                value={busId}
                placeholder="e.g. ST-B0001"
                disabled={status === "ACTIVE" || status === "PAUSED"}
                onChange={(e) => setBusId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-line px-3 py-2.5 text-sm text-navy-900 outline-none focus:border-navy-900"
              />
            </label>
            )}
            <label className="text-xs font-medium text-muted">
              {vehicle === "train" ? "Start date (date the train left its first station)" : "Start date (date the bus started its trip)"}
              <input
                value={tripId}
                disabled={status === "ACTIVE" || status === "PAUSED"}
                onChange={(e) => setTripId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-line px-3 py-2.5 text-sm text-navy-900 outline-none focus:border-navy-900"
              />
            </label>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-3 rounded-xl bg-canvas p-3 text-xs">
            <div>
              <p className="text-muted">GPS Permission</p>
              <p className="mt-0.5 font-semibold capitalize text-navy-900">{permission}</p>
            </div>
            <div>
              <p className="text-muted">Accuracy</p>
              <p className="mt-0.5 font-semibold text-navy-900">{accuracy !== null ? `±${Math.round(accuracy)} m` : "—"}</p>
            </div>
            <div>
              <p className="text-muted">Current Position</p>
              <p className="mt-0.5 font-semibold text-navy-900">
                {coords ? `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}` : "Waiting"}
              </p>
            </div>
            <div>
              <p className="text-muted">Last Sent</p>
              <p className="mt-0.5 font-semibold text-navy-900">{formatTimeIST(lastSentAt)}</p>
            </div>
          </div>

          {error && (
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red-600" />
              <span>{error}</span>
            </div>
          )}

          {lastSentAt && !error && (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
              <CheckCircle2 className="size-4 shrink-0" />
              <span>Location sent at {formatTimeIST(lastSentAt)}. Customers tracking this {vehicle} now see it live.</span>
            </div>
          )}

          {vehicle === "train" && trainReply && (
            <div className="mt-3 grid grid-cols-2 gap-3 rounded-xl border border-line p-3 text-xs">
              <div>
                <p className="text-muted">Position on route</p>
                <p className="mt-0.5 font-semibold text-navy-900">{trainReply.positionType === "GPS" ? (trainReply.section ?? "On route") : "Not on this train's route"}</p>
              </div>
              <div>
                <p className="text-muted">Km covered</p>
                <p className="mt-0.5 font-semibold text-navy-900">{trainReply.kmCovered ?? "—"}</p>
              </div>
              <div>
                <p className="text-muted">Running</p>
                <p className={`mt-0.5 font-semibold ${(trainReply.delayMinutes ?? 0) > 0 ? "text-red-700" : "text-emerald-700"}`}>
                  {trainReply.delayMinutes === null ? "—" : trainReply.delayMinutes > 0 ? `${trainReply.delayMinutes} min late` : "On time"}
                </p>
              </div>
              <div>
                <p className="text-muted">Next station</p>
                <p className="mt-0.5 font-semibold text-navy-900">
                  {trainReply.nextStation ? `${trainReply.nextStation.name} · ${trainReply.nextStation.kmAway} km` : "—"}
                </p>
              </div>
              {coords?.speed !== null && coords?.speed !== undefined && (
                <div className="col-span-2">
                  <p className="text-muted">Speed</p>
                  <p className="mt-0.5 text-lg font-bold text-navy-900">{coords.speed} km/h</p>
                </div>
              )}
            </div>
          )}

          <div className="mt-5 grid grid-cols-2 gap-2.5">
            {(status === "IDLE" || status === "COMPLETED") && (
              <Button block className="col-span-2" onClick={() => void handleStart()}>
                <Play className="mr-1.5 size-4" /> Start Live Tracking
              </Button>
            )}
            {status === "ACTIVE" && (
              <Button variant="outline" block onClick={() => void handlePause()}>
                <Pause className="mr-1.5 size-4" /> Pause
              </Button>
            )}
            {status === "PAUSED" && (
              <Button block onClick={() => void handleResume()}>
                <Play className="mr-1.5 size-4" /> Resume
              </Button>
            )}
            {(status === "ACTIVE" || status === "PAUSED") && (
              <Button variant="outline" block onClick={() => void handleEnd()} className="border-red-200 text-red-700 hover:bg-red-50">
                <Square className="mr-1.5 size-4" /> End Journey
              </Button>
            )}
          </div>

          <p className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] leading-relaxed text-amber-900">
            {isNativeApp() ? (
              <>
                <strong>Keep the app open:</strong> GPS updates are sent while the Surya Travels app is on screen. Android/iOS may pause them when the screen locks or you switch apps, so keep this screen open during an active trip.
              </>
            ) : (
              <>
                <strong>Mobile browser limitation:</strong> Browsers may pause GPS updates when the screen locks or this tab moves to the background. Keep this screen open during an active trip. The Surya Travels Android app gives more reliable GPS on long trips.
              </>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
