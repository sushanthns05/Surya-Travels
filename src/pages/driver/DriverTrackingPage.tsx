import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Navigation, Pause, Play, Square } from "lucide-react";
import { Badge, Button } from "@/components/common/ui";
import { useAuth } from "@/contexts/AuthContext";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { formatTimeIST, todayDateInput, trackingApi } from "@/services/tracking";

export function DriverTrackingPage() {
  useDocumentTitle("Driver Live GPS Tracking");
  const { user } = useAuth();
  const [busId, setBusId] = useState("demo-bus-ka01");
  const [tripId, setTripId] = useState(todayDateInput());
  const [demoMode, setDemoMode] = useState(true);
  const [status, setStatus] = useState<"IDLE" | "ACTIVE" | "PAUSED" | "COMPLETED">("IDLE");
  const [permission, setPermission] = useState<string>("prompt");
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [coords, setCoords] = useState<{ lat: number; lng: number; speed: number | null } | null>(null);
  const [lastSentAt, setLastSentAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);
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
      if (watchIdRef.current !== null && "geolocation" in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const stopWatcher = () => {
    if (watchIdRef.current !== null && "geolocation" in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  };

  const startGpsWatcher = () => {
    if (!("geolocation" in navigator)) {
      setError("Geolocation is not supported on this device/browser.");
      return;
    }
    stopWatcher();
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        const speedKmh = pos.coords.speed !== null && pos.coords.speed >= 0 ? Math.round(pos.coords.speed * 3.6) : null;
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude, speed: speedKmh });
        setAccuracy(pos.coords.accuracy);
        setPermission("granted");

        // Throttle to every 7 seconds to conserve battery & data
        if (now - lastSendRef.current < 7000) return;
        lastSendRef.current = now;

        void trackingApi
          .postBusLocation({
            busId,
            tripId,
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            speed: speedKmh,
            heading: pos.coords.heading ?? null,
            accuracy: pos.coords.accuracy,
            timestamp: now,
          })
          .then(() => {
            setLastSentAt(now);
            setError(null);
          })
          .catch((e) => setError(e instanceof Error ? e.message : "Failed to send GPS update."));
      },
      (geoErr) => {
        setError(geoErr.message || "Location permission denied.");
        if (geoErr.code === geoErr.PERMISSION_DENIED) setPermission("denied");
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
    );
  };

  const handleStart = async () => {
    setError(null);
    try {
      await trackingApi.startBusSession(busId, tripId, demoMode);
      setStatus("ACTIVE");
      startGpsWatcher();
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
      startGpsWatcher();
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
            <label className="flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" checked={demoMode} disabled={status === "ACTIVE"} onChange={(e) => setDemoMode(e.target.checked)} />
              Mark session as DEMO (uncheck for authorized LIVE fleet trip)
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
            <strong>Mobile browser limitation:</strong> Browsers may pause GPS updates when the screen locks or this tab moves to the background. Keep this screen open during an active trip. Reliable continuous background GPS requires a native Android driver app (supported by this same backend API).
          </p>
        </div>
      </div>
    </div>
  );
}
