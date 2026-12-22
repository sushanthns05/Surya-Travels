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
  kind: "train" | "bus" | "bus-stale" | "bus-offline" | "source" | "destination" | "stop" | "halt";
  /** Small text under a vehicle marker, e.g. its speed. */
  badge?: string;
  /** Live vehicles pulse; estimated ones don't. */
  pulse?: boolean;
}

const MOVING = new Set<MapMarker["kind"]>(["train", "bus", "bus-stale", "bus-offline"]);
const ANIMATION_MS = 1200;

interface TrackingMapProps {
  polyline?: [number, number][];
  markers: MapMarker[];
  focusPoint?: [number, number] | null;
  dataMode?: DataMode;
  heightClass?: string;
  estimatedLabel?: string | null;
  onMarkerClick?: (id: string) => void;
}

function createIcon(kind: MapMarker["kind"], badge?: string, pulse?: boolean): L.DivIcon {
  const styles: Record<MapMarker["kind"], { bg: string; border: string; size: number; text: string }> = {
    train: { bg: "#0f2744", border: "#f59e0b", size: 32, text: "🚆" },
    bus: { bg: "#059669", border: "#ffffff", size: 32, text: "🚌" },
    "bus-stale": { bg: "#d97706", border: "#ffffff", size: 30, text: "🚌" },
    "bus-offline": { bg: "#64748b", border: "#ffffff", size: 28, text: "🚌" },
    source: { bg: "#0f2744", border: "#ffffff", size: 16, text: "" },
    destination: { bg: "#dc2626", border: "#ffffff", size: 16, text: "" },
    stop: { bg: "#2563eb", border: "#ffffff", size: 12, text: "" },
    halt: { bg: "#ffffff", border: "#64748b", size: 10, text: "" },
  };
  const s = styles[kind];
  const isEmoji = Boolean(s.text);
  const ring = pulse ? `<span class="surya-pulse" style="position:absolute;inset:-6px;border-radius:9999px;border:3px solid ${kind === "train" ? "#f59e0b" : "#10b981"};"></span>` : "";
  const label = badge ? `<span style="position:absolute;top:${s.size + 2}px;left:50%;transform:translateX(-50%);white-space:nowrap;background:#0f2744;color:#fff;font:700 10px/1.4 system-ui,sans-serif;padding:1px 6px;border-radius:9999px;box-shadow:0 1px 4px rgba(0,0,0,.3)">${badge}</span>` : "";
  return L.divIcon({
    className: "surya-tracking-marker",
    html: `<div style="position:relative;width:${s.size}px;height:${s.size}px">${ring}<div style="position:relative;width:${s.size}px;height:${s.size}px;border-radius:${kind === "halt" ? "2px;transform:rotate(45deg)" : "9999px"};background:${s.bg};border:2.5px solid ${s.border};box-shadow:0 2px 8px rgba(15,39,68,0.35);display:flex;align-items:center;justify-content:center;font-size:${isEmoji ? 15 : 10}px;">${s.text}</div>${label}</div>`,
    iconSize: [s.size, s.size],
    iconAnchor: [s.size / 2, s.size / 2],
  });
}

let pulseStyleAdded = false;
function addPulseStyle() {
  if (pulseStyleAdded || typeof document === "undefined") return;
  pulseStyleAdded = true;
  const el = document.createElement("style");
  el.textContent = "@keyframes surya-pulse{0%{transform:scale(.8);opacity:.9}100%{transform:scale(1.9);opacity:0}}.surya-pulse{animation:surya-pulse 1.6s ease-out infinite}@media (prefers-reduced-motion: reduce){.surya-pulse{animation:none}}";
  document.head.appendChild(el);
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

  // Route and stations: redrawn only when they change, and the view is fitted only the first time (or for a new
  // route), so live updates never reset the zoom the customer chose.
  const staticMarkers = markers.filter((m) => !MOVING.has(m.kind));
  const movingMarkers = markers.filter((m) => MOVING.has(m.kind));
  const staticKey = JSON.stringify([polyline, staticMarkers.map((m) => [m.id, m.lat, m.lng, m.kind, m.label, m.sublabel]), dataMode]);
  const routeKey = JSON.stringify([polyline[0], polyline[polyline.length - 1], polyline.length, staticMarkers.length]);
  const fittedRef = useRef<string | null>(null);
  const vehiclesRef = useRef(new Map<string, { marker: L.Marker; anim: number | null; key: string }>());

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
    for (const m of staticMarkers) {
      if (!Number.isFinite(m.lat) || !Number.isFinite(m.lng)) continue;
      const marker = L.marker([m.lat, m.lng], { icon: createIcon(m.kind) }).addTo(layer);
      marker.bindPopup(`<strong>${m.label}</strong>${m.sublabel ? `<br/><span style="color:#475569;font-size:12px;">${m.sublabel}</span>` : ""}`);
      if (onMarkerClick) marker.on("click", () => onMarkerClick(m.id));
      bounds.push([m.lat, m.lng]);
    }
    for (const m of movingMarkers) if (Number.isFinite(m.lat)) bounds.push([m.lat, m.lng]);
    if (fittedRef.current !== routeKey) {
      fittedRef.current = routeKey;
      if (bounds.length >= 2) map.fitBounds(bounds, { padding: [40, 40], maxZoom: 13 });
      else if (bounds.length === 1) map.setView(bounds[0]!, 11);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staticKey, onMarkerClick]);

  // Vehicles: one persistent marker each, gliding to every new position instead of jumping.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    addPulseStyle();
    const seen = new Set<string>();
    for (const m of movingMarkers) {
      if (!Number.isFinite(m.lat) || !Number.isFinite(m.lng)) continue;
      seen.add(m.id);
      const key = `${m.kind}|${m.badge ?? ""}|${m.pulse ? 1 : 0}`;
      const popup = `<strong>${m.label}</strong>${m.sublabel ? `<br/><span style="color:#475569;font-size:12px;">${m.sublabel}</span>` : ""}`;
      let v = vehiclesRef.current.get(m.id);
      if (!v) {
        const marker = L.marker([m.lat, m.lng], { icon: createIcon(m.kind, m.badge, m.pulse), zIndexOffset: 1000 }).addTo(map);
        marker.bindPopup(popup);
        if (onMarkerClick) marker.on("click", () => onMarkerClick(m.id));
        v = { marker, anim: null, key };
        vehiclesRef.current.set(m.id, v);
        continue;
      }
      if (v.key !== key) {
        v.marker.setIcon(createIcon(m.kind, m.badge, m.pulse));
        v.key = key;
      }
      v.marker.setPopupContent(popup);
      const from = v.marker.getLatLng();
      const to = L.latLng(m.lat, m.lng);
      if (from.equals(to)) continue;
      if (v.anim !== null) cancelAnimationFrame(v.anim);
      const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (reduce || from.distanceTo(to) > 50_000) {
        v.marker.setLatLng(to);
        continue;
      }
      const start = performance.now();
      const entry = v;
      const step = (t: number) => {
        const k = Math.min(1, (t - start) / ANIMATION_MS);
        const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        entry.marker.setLatLng([from.lat + (to.lat - from.lat) * e, from.lng + (to.lng - from.lng) * e]);
        entry.anim = k < 1 ? requestAnimationFrame(step) : null;
      };
      entry.anim = requestAnimationFrame(step);
    }
    for (const [id, v] of vehiclesRef.current) {
      if (seen.has(id)) continue;
      if (v.anim !== null) cancelAnimationFrame(v.anim);
      v.marker.remove();
      vehiclesRef.current.delete(id);
    }
  }, [movingMarkers, onMarkerClick]);

  useEffect(() => {
    const vehicles = vehiclesRef.current;
    return () => {
      for (const v of vehicles.values()) if (v.anim !== null) cancelAnimationFrame(v.anim);
      vehicles.clear();
    };
  }, []);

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
    if (target) map.setView(target as [number, number], Math.max(map.getZoom(), 12), { animate: true });
  };

  return (
    <div
      className={fullscreen ? "fixed inset-0 z-50 bg-white" : "relative overflow-hidden rounded-2xl border border-line bg-white shadow-sm"}
      style={fullscreen ? { margin: 0 } : undefined}
    >
      {/* Leaflet adds its own classes to the map element, so that element's className must never change: React would
          wipe them and the map tiles would disappear. The size goes on the wrapper instead. */}
      <div className={fullscreen ? "h-full w-full" : `w-full ${heightClass}`}>
        <div ref={containerRef} className="h-full w-full" />
      </div>

      {/* Mode Badge Overlay */}
      <div className="pointer-events-none absolute left-14 top-3 z-[400] flex flex-wrap items-center gap-2">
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

