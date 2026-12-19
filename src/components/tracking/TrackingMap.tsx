import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Crosshair, Maximize2, Minimize2, Route as RouteIcon } from "lucide-react";
import type { DataMode } from "@/services/tracking";

export interface MapMarker {
  id: string;
  lat: number;
  lng: number;
  label: string;
  sublabel?: string;
  kind: "train" | "bus" | "bus-stale" | "bus-offline" | "source" | "destination" | "stop";
}

interface TrackingMapProps {
  polyline?: [number, number][];
  markers: MapMarker[];
  focusPoint?: [number, number] | null;
  dataMode?: DataMode;
  heightClass?: string;
  estimatedLabel?: string | null;
  onMarkerClick?: (id: string) => void;
}

function createIcon(kind: MapMarker["kind"]): L.DivIcon {
  const styles: Record<MapMarker["kind"], { bg: string; border: string; size: number; text: string }> = {
    train: { bg: "#0f2744", border: "#f59e0b", size: 32, text: "🚆" },
    bus: { bg: "#059669", border: "#ffffff", size: 32, text: "🚌" },
    "bus-stale": { bg: "#d97706", border: "#ffffff", size: 30, text: "🚌" },
    "bus-offline": { bg: "#64748b", border: "#ffffff", size: 28, text: "🚌" },
    source: { bg: "#0f2744", border: "#ffffff", size: 16, text: "" },
    destination: { bg: "#dc2626", border: "#ffffff", size: 16, text: "" },
    stop: { bg: "#2563eb", border: "#ffffff", size: 12, text: "" },
  };
  const s = styles[kind];
  const isEmoji = Boolean(s.text);
  return L.divIcon({
    className: "surya-tracking-marker",
    html: `<div style="width:${s.size}px;height:${s.size}px;border-radius:9999px;background:${s.bg};border:2.5px solid ${s.border};box-shadow:0 2px 8px rgba(15,39,68,0.35);display:flex;align-items:center;justify-content:center;font-size:${isEmoji ? 15 : 10}px;transition:transform 0.4s ease;">${s.text}</div>`,
    iconSize: [s.size, s.size],
    iconAnchor: [s.size / 2, s.size / 2],
  });
}

export function TrackingMap({
  polyline = [],
  markers,
  focusPoint,
  dataMode,
  heightClass = "h-[420px]",
  estimatedLabel,
  onMarkerClick,
}: TrackingMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [15.5, 76.5],
      zoom: 6,
      zoomControl: true,
    });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 18,
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    const bounds: [number, number][] = [];

    if (polyline.length >= 2) {
      L.polyline(polyline, { color: "#0f2744", weight: 4, opacity: 0.85, dashArray: dataMode === "SCHEDULE" ? "8 6" : undefined }).addTo(layer);
      bounds.push(...polyline);
    }

    for (const m of markers) {
      if (!Number.isFinite(m.lat) || !Number.isFinite(m.lng)) continue;
      const marker = L.marker([m.lat, m.lng], { icon: createIcon(m.kind) }).addTo(layer);
      marker.bindPopup(`<strong>${m.label}</strong>${m.sublabel ? `<br/><span style="color:#475569;font-size:12px;">${m.sublabel}</span>` : ""}`);
      if (onMarkerClick) {
        marker.on("click", () => onMarkerClick(m.id));
      }
      bounds.push([m.lat, m.lng]);
    }

    if (bounds.length >= 2) {
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 13 });
    } else if (bounds.length === 1) {
      map.setView(bounds[0]!, 11);
    }
  }, [polyline, markers, dataMode, onMarkerClick]);

  useEffect(() => {
    setTimeout(() => mapRef.current?.invalidateSize(), 150);
  }, [fullscreen]);

  const fitRoute = () => {
    const map = mapRef.current;
    if (!map) return;
    const pts = polyline.length >= 2 ? polyline : markers.map((m) => [m.lat, m.lng] as [number, number]);
    if (pts.length >= 2) map.fitBounds(pts, { padding: [40, 40], maxZoom: 13 });
    else if (pts.length === 1) map.setView(pts[0]!, 12);
  };

  const locateVehicle = () => {
    const map = mapRef.current;
    if (!map) return;
    const target = focusPoint ?? (markers.find((m) => m.kind === "train" || m.kind.startsWith("bus")) ? [markers.find((m) => m.kind === "train" || m.kind.startsWith("bus"))!.lat, markers.find((m) => m.kind === "train" || m.kind.startsWith("bus"))!.lng] : null);
    if (target) map.setView(target as [number, number], 12, { animate: true });
  };

  return (
    <div className={fullscreen ? "fixed inset-0 z-50 bg-white" : "relative overflow-hidden rounded-2xl border border-line bg-white shadow-sm"}>
      <div ref={containerRef} className={fullscreen ? "h-full w-full" : `w-full ${heightClass}`} />

      {/* Mode Badge Overlay */}
      <div className="pointer-events-none absolute left-3 top-3 z-[400] flex flex-wrap items-center gap-2">
        {dataMode && (
          <span
            className={`rounded-full px-3 py-1 text-xs font-bold tracking-wide shadow ${
              dataMode === "LIVE"
                ? "bg-emerald-600 text-white"
                : dataMode === "SCHEDULE"
                ? "bg-amber-500 text-navy-950"
                : "bg-slate-700 text-white"
            }`}
          >
            {dataMode === "LIVE" ? "● LIVE" : dataMode === "SCHEDULE" ? "TIMETABLE" : "UNAVAILABLE"}
          </span>
        )}
        {estimatedLabel && (
          <span className="rounded-full bg-white/95 px-2.5 py-1 text-xs font-medium text-navy-900 shadow backdrop-blur">
            {estimatedLabel}
          </span>
        )}
      </div>

      {/* Map Controls */}
      <div className="absolute right-3 top-3 z-[400] flex flex-col gap-1.5">
        <button
          type="button"
          onClick={locateVehicle}
          title="Locate vehicle"
          className="grid size-9 place-items-center rounded-lg border border-line bg-white text-navy-900 shadow hover:bg-canvas"
        >
          <Crosshair className="size-4" />
        </button>
        <button
          type="button"
          onClick={fitRoute}
          title="Fit full route"
          className="grid size-9 place-items-center rounded-lg border border-line bg-white text-navy-900 shadow hover:bg-canvas"
        >
          <RouteIcon className="size-4" />
        </button>
        <button
          type="button"
          onClick={() => setFullscreen((v) => !v)}
          title={fullscreen ? "Exit fullscreen" : "Fullscreen map"}
          className="grid size-9 place-items-center rounded-lg border border-line bg-white text-navy-900 shadow hover:bg-canvas"
        >
          {fullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
        </button>
      </div>
    </div>
  );
}

