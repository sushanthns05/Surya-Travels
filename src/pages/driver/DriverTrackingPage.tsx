import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Navigation, Pause, Play, Square } from "lucide-react";
import { Badge, Button } from "@/components/common/ui";
import { useAuth } from "@/contexts/AuthContext";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { formatTimeIST, todayDateInput, trackingApi } from "@/services/tracking";
import { isNativeApp, watchLocation } from "@/native/platform";

export function DriverTrackingPage() {
  useDocumentTitle("Driver Live GPS Tracking");
  const { user } = useAuth();
  const [busId, setBusId] = useState("");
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
    };
  }, []);

  const stopWatcher = () => {
    stopWatchRef.current?.();
    stopWatchRef.current = null;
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

        // Throttle to every 7 seconds to conserve battery & data
        if (now - lastSendRef.current < 7000) return;
        lastSendRef.current = now;

        void trackingApi
          .postBusLocation({
            busId,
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
    try {
      await trackingApi.startBusSession(busId, tripId);
      setStatus("ACTIVE");
      await startGpsWatcher();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start tracking session.");
    }
  };

  const handlePause = async () => {
    setError(null);
    stopWatcher();
    try {
      await trackingApi.updateBusSession("pause", busId, tripId);
      setStatus("PAUSED");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not pause tracking.");
    }
  };

  const handleResume = async () => {
    setError(null);
    try {
      await trackingApi.updateBusSession("resume", busId, tripId);
      setStatus("ACTIVE");
      await startGpsWatcher();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not resume tracking.");
    }
  };

  const handleEnd = async () => {
    setError(null);
    stopWatcher();
    try {
      await trackingApi.updateBusSession("end", busId, tripId);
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
                <h1 className="text-lg font-bold text-navy-900">Driver GPS Tracking</h1>
                <p className="text-xs text-muted">{user?.displayName || user?.email}</p>
              </div>
            </div>
            <Badge tone={status === "ACTIVE" ? "green" : status === "PAUSED" ? "amber" : "neutral"}>{status}</Badge>
          </div>

          <div className="mt-5 grid gap-3">
            <label className="text-xs font-medium text-muted">
              Assigned Bus ID
              <input
                value={busId}
                disabled={status === "ACTIVE"}
                onChange={(e) => setBusId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-line px-3 py-2.5 text-sm text-navy-900 outline-none focus:border-navy-900"
              />
            </label>
            <label className="text-xs font-medium text-muted">
              Trip ID / Date
              <input
                value={tripId}
                disabled={status === "ACTIVE"}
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
              <span>GPS location synced to Render backend at {formatTimeIST(lastSentAt)}.</span>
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
                <strong>Mobile browser limitation:</strong> Browsers may pause GPS updates when the screen locks or this tab moves to the background. Keep this screen open during an active trip. Reliable continuous background GPS requires a native Android driver app (supported by this same backend API).
              </>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
