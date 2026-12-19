import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Square } from "lucide-react";
import { Badge, Button, Spinner } from "@/components/common/ui";
import { TrackingMap, type MapMarker } from "@/components/tracking/TrackingMap";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { createTrackingSocket, formatTimeIST, relativeAge, trackingApi, type BusLiveLocation } from "@/services/tracking";

export function AdminLiveTracking() {
  useDocumentTitle("Admin — Live Fleet Tracking");
  const [summary, setSummary] = useState({ total: 0, active: 0, stale: 0, delayed: 0, offline: 0, completed: 0 });
  const [vehicles, setVehicles] = useState<BusLiveLocation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await trackingApi.getAdminFleet();
      setSummary(res.summary);
      setVehicles(res.vehicles);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load fleet status.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    let active = true;
    let cleanup = () => {};
    void createTrackingSocket().then((socket) => {
      if (!active) {
        socket.disconnect();
        return;
      }
      socket.emit("tracking:subscribe", { type: "admin-fleet" });
      socket.on("bus:location", (updated: BusLiveLocation) => {
        setVehicles((prev) => {
          const idx = prev.findIndex((v) => v.busId === updated.busId && v.tripId === updated.tripId);
          if (idx === -1) return [updated, ...prev];
          const next = [...prev];
          next[idx] = updated;
          return next;
        });
      });
      cleanup = () => {
        socket.emit("tracking:unsubscribe", { type: "admin-fleet" });
        socket.disconnect();
      };
    });
    return () => {
      active = false;
      cleanup();
    };
  }, [load]);

  const selected = useMemo(
    () => vehicles.find((v) => `${v.busId}_${v.tripId}` === selectedId) ?? vehicles[0] ?? null,
    [vehicles, selectedId],
  );

  const markers = useMemo<MapMarker[]>(
    () =>
      vehicles
        .filter((v) => v.latitude !== null && v.longitude !== null)
        .map((v) => ({
          id: `${v.busId}_${v.tripId}`,
          lat: v.latitude!,
          lng: v.longitude!,
          label: `${v.fleetNo} · ${v.trackingStatus}`,
          sublabel: `${v.routeLabel} · ${relativeAge(v.lastUpdatedAt)}`,
          kind: v.freshness === "OFFLINE" ? "bus-offline" : v.freshness === "STALE" ? "bus-stale" : "bus",
        })),
    [vehicles],
  );

  const forceEnd = async (v: BusLiveLocation) => {
    if (!confirm(`End tracking session for ${v.fleetNo} (${v.tripId})?`)) return;
    await trackingApi.updateBusSession("end", v.busId, v.tripId);
    void load();
  };

  if (loading) return <Spinner label="Loading live fleet..." className="py-20" />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-navy-900">Live Fleet Tracking</h2>
          <p className="text-sm text-muted">Real-time bus positions streamed over Socket.IO</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()}>
          <RefreshCw className="mr-1.5 size-3.5" /> Refresh
        </Button>
      </div>

      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Kpi label="Total Tracked" value={summary.total} />
        <Kpi label="Active" value={summary.active} tone="green" />
        <Kpi label="Delayed" value={summary.delayed} tone="amber" />
        <Kpi label="Stale" value={summary.stale} tone="red" />
        <Kpi label="Offline" value={summary.offline} />
        <Kpi label="Completed" value={summary.completed} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <TrackingMap
          markers={markers}
          polyline={selected?.routePolyline ?? []}
          onMarkerClick={(id) => setSelectedId(id)}
          heightClass="h-[460px]"
        />

        <div className="rounded-2xl border border-line bg-white p-4 shadow-sm">
          <h3 className="mb-3 font-semibold text-navy-900">Tracked Vehicles</h3>
          {vehicles.length === 0 ? (
            <p className="py-12 text-center text-sm text-muted">No active GPS tracking sessions yet.</p>
          ) : (
            <div className="max-h-[400px] space-y-2.5 overflow-y-auto pr-1">
              {vehicles.map((v) => {
                const key = `${v.busId}_${v.tripId}`;
                const active = selected && `${selected.busId}_${selected.tripId}` === key;
                return (
                  <div
                    key={key}
                    onClick={() => setSelectedId(key)}
                    className={`cursor-pointer rounded-xl border p-3 transition ${
                      active ? "border-navy-900 bg-navy-50/60" : "border-line hover:border-navy-300"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-navy-900">{v.fleetNo}</span>
                      <div className="flex gap-1">
                        <Badge tone={v.dataMode === "LIVE" ? "green" : "amber"}>{v.dataMode}</Badge>
                        <Badge tone={v.freshness === "FRESH" ? "green" : v.freshness === "STALE" ? "red" : "neutral"}>{v.freshness}</Badge>
                      </div>
                    </div>
                    <p className="mt-1 text-xs text-muted">{v.routeLabel} · Trip {v.tripId}</p>
                    <div className="mt-2 flex items-center justify-between text-xs text-muted">
                      <span>Updated {relativeAge(v.lastUpdatedAt)} ({formatTimeIST(v.lastUpdatedAt)})</span>
                      {v.trackingStatus !== "COMPLETED" && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void forceEnd(v);
                          }}
                          className="inline-flex items-center gap-1 font-semibold text-red-700 hover:underline"
                        >
                          <Square className="size-3" /> End
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Kpi({ label, value, tone }: { label: string; value: number; tone?: "green" | "amber" | "red" }) {
  const color = tone === "green" ? "text-emerald-700" : tone === "amber" ? "text-amber-700" : tone === "red" ? "text-red-700" : "text-navy-900";
  return (
    <div className="rounded-xl border border-line bg-white p-3.5 shadow-sm">
      <p className="text-xs text-muted">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${color}`}>{value}</p>
    </div>
  );
}
