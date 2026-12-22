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
  /** Direction of travel in degrees from north: close up, a bus is drawn from above, pointing along the road. */
  heading?: number;
}

/** Something on the road itself: S traffic signal, B speed bump, T toll plaza, L railway level crossing. */
export interface MapRoadMark {
  id: string;
  kind: "S" | "B" | "T" | "L";
  lat: number;
  lng: number;
  label: string;
}
/** Zoom from which each is drawn. */
const MARK_ZOOM: Record<MapRoadMark["kind"], number> = { T: 12, S: 14, L: 14, B: 15 };
/** Zoom from which the bus is drawn from above. */
const CLOSE_ZOOM = 16;

const MOVING = new Set<MapMarker["kind"]>(["train", "bus", "bus-stale", "bus-offline"]);
/** Vehicles get a new position every second: an even glide of the same length looks like steady driving. */
const ANIMATION_MS = 1000;

interface TrackingMapProps {
  polyline?: [number, number][];
  markers: MapMarker[];
  focusPoint?: [number, number] | null;
  dataMode?: DataMode;
  heightClass?: string;
  estimatedLabel?: string | null;
  onMarkerClick?: (id: string) => void;
  /** Signals, bumps, tolls and crossings along the road, shown when zoomed in. */
  roadMarks?: MapRoadMark[];
  /** The signal the vehicle is waiting at (its id): shown red. */
  redMark?: string | null;
}

const lamp = (color: string, on: boolean) => `<span style="width:6px;height:6px;border-radius:50%;background:${on ? color : "#475569"};${on ? `box-shadow:0 0 5px ${color}` : ""}"></span>`;
function markHtml(kind: MapRoadMark["kind"], red = false): string {
  if (kind === "S")
    return `<span style="display:inline-flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;width:12px;height:26px;border-radius:4px;background:#0f172a;border:1.5px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.45)">${lamp("#ef4444", true)}${lamp("#fbbf24", !red)}${lamp("#22c55e", !red)}</span>`;
  if (kind === "B")
    return `<span style="display:inline-block;width:24px;height:9px;border-radius:5px 5px 2px 2px;background:repeating-linear-gradient(115deg,#facc15 0 5px,#111827 5px 10px);border:1.5px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.45)"></span>`;
  if (kind === "T")
    return `<span style="display:inline-block;padding:1px 6px;border-radius:5px;background:#1d4ed8;color:#fff;font:700 10px/1.5 system-ui,sans-serif;border:1.5px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)">TOLL</span>`;
  return `<span style="display:inline-grid;place-items:center;width:20px;height:20px;border-radius:4px;background:#fff;color:#dc2626;font:900 15px/1 system-ui,sans-serif;border:2px solid #dc2626;box-shadow:0 1px 4px rgba(0,0,0,.4)">&#10005;</span>`;
}
const MARK_SIZE: Record<MapRoadMark["kind"], [number, number]> = { S: [12, 26], B: [24, 9], T: [40, 18], L: [20, 20] };

/** A bus seen from above, its front towards the top; the map turns it along the road. */
const BUS_TOP = `<svg width="20" height="46" viewBox="0 0 20 46" style="filter:drop-shadow(0 2px 3px rgba(15,39,68,.5))"><rect x="1" y="1" width="18" height="44" rx="4" fill="#059669" stroke="#fff" stroke-width="1.6"/><path d="M3.4 6.5Q10 3.2 16.6 6.5L15.6 11H4.4Z" fill="#0f2744"/><rect x="4" y="40" width="12" height="2.6" rx="1" fill="#0f2744"/><rect x="5.5" y="15" width="9" height="6" rx="1.5" fill="#d1fae5"/><rect x="5.5" y="25" width="9" height="9" rx="1.5" fill="#34d399"/><circle cx="4" cy="3.4" r="1.2" fill="#fde68a"/><circle cx="16" cy="3.4" r="1.2" fill="#fde68a"/></svg>`;
function createBusTopIcon(heading: number): L.DivIcon {
  return L.divIcon({
    className: "surya-tracking-marker",
    html: `<div style="position:relative;width:46px;height:46px;display:grid;place-items:center"><span class="surya-pulse" style="position:absolute;inset:6px;border-radius:9999px;border:3px solid #10b981"></span><div class="surya-heading" style="position:relative;height:46px;transform:rotate(${heading}deg);transition:transform .8s linear">${BUS_TOP}</div></div>`,
    iconSize: [46, 46],
    iconAnchor: [23, 23],
  });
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
  roadMarks,
  redMark,
}: TrackingMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [zoom, setZoom] = useState(6);
  // After "Locate vehicle" the map keeps the vehicle in view, until the customer moves the map.
  const [follow, setFollow] = useState(false);
  const followRef = useRef(false);
  followRef.current = follow;
  // Moving the map while it is zooming cancels the zoom: following waits until it is done.
  const zoomingRef = useRef(false);
  const marksRef = useRef<L.LayerGroup | null>(null);
  const roadRef = useRef<L.Polyline | null>(null);
  const close = zoom >= CLOSE_ZOOM;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [15.5, 76.5],
      zoom: 6,
      zoomControl: true,
    });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map);
    map.on("zoomstart", () => (zoomingRef.current = true));
    map.on("zoomend", () => {
      zoomingRef.current = false;
      setZoom(map.getZoom());
    });
    map.on("dragstart", () => setFollow(false));
    marksRef.current = L.layerGroup().addTo(map);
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
      roadRef.current = L.polyline(polyline, { color: "#0f2744", weight: 4, opacity: map.getZoom() >= CLOSE_ZOOM ? 0.45 : 0.85, smoothFactor: 0.6, dashArray: dataMode === "SCHEDULE" ? "8 6" : undefined }).addTo(layer);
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
      // At once, not animated: in a tab that isn't being drawn the animation waits, and would later undo a zoom.
      if (bounds.length >= 2) map.fitBounds(bounds, { padding: [40, 40], maxZoom: 13, animate: false });
      else if (bounds.length === 1) map.setView(bounds[0]!, 11, { animate: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staticKey, onMarkerClick]);

  // Signals, bumps, tolls and crossings: only those in view, and only close enough to tell them apart.
  useEffect(() => {
    const map = mapRef.current;
    const layer = marksRef.current;
    if (!map || !layer) return;
    const draw = () => {
      layer.clearLayers();
      const z = map.getZoom();
      if (!roadMarks?.length || z < 12) return;
      const view = map.getBounds().pad(0.2);
      for (const m of roadMarks) {
        if (z < MARK_ZOOM[m.kind] || !view.contains([m.lat, m.lng])) continue;
        const [w, h] = MARK_SIZE[m.kind];
        // A signal stands beside the road; a bump, a toll and a crossing are on it.
        const icon = L.divIcon({ className: "surya-road-mark", html: markHtml(m.kind, m.id === redMark), iconSize: [w, h], iconAnchor: m.kind === "S" ? [-20, h / 2] : [w / 2, h / 2] });
        L.marker([m.lat, m.lng], { icon, zIndexOffset: -500, title: m.label, alt: m.label }).bindPopup(`<strong>${m.label}</strong>`).addTo(layer);
      }
    };
    draw();
    map.on("moveend", draw);
    return () => {
      map.off("moveend", draw);
    };
  }, [roadMarks, redMark]);

  // Close up the road under the line should be seen too.
  useEffect(() => {
    roadRef.current?.setStyle({ opacity: close ? 0.45 : 0.85 });
  }, [close]);

  // Vehicles: one persistent marker each, gliding to every new position instead of jumping.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    addPulseStyle();
    const seen = new Set<string>();
    for (const m of movingMarkers) {
      if (!Number.isFinite(m.lat) || !Number.isFinite(m.lng)) continue;
      seen.add(m.id);
      const fromAbove = close && m.kind === "bus" && m.heading !== undefined;
      const icon = () => (fromAbove ? createBusTopIcon(m.heading!) : createIcon(m.kind, m.badge, m.pulse));
      const key = `${m.kind}|${m.badge ?? ""}|${m.pulse ? 1 : 0}|${fromAbove ? 1 : 0}`;
      const popup = `<strong>${m.label}</strong>${m.sublabel ? `<br/><span style="color:#475569;font-size:12px;">${m.sublabel}</span>` : ""}`;
      let v = vehiclesRef.current.get(m.id);
      if (!v) {
        const marker = L.marker([m.lat, m.lng], { icon: icon(), zIndexOffset: 1000 }).addTo(map);
        marker.bindPopup(popup);
        if (onMarkerClick) marker.on("click", () => onMarkerClick(m.id));
        v = { marker, anim: null, key };
        vehiclesRef.current.set(m.id, v);
        continue;
      }
      if (v.key !== key) {
        v.marker.setIcon(icon());
        v.key = key;
      } else if (fromAbove) {
        const el = v.marker.getElement()?.querySelector<HTMLElement>(".surya-heading");
        if (el) {
          // Turn the short way round (359° to 1° is two degrees, not a full circle).
          const was = Number(/-?[\d.]+/.exec(el.style.transform)?.[0] ?? 0);
          el.style.transform = `rotate(${was + ((((m.heading! - was) % 360) + 540) % 360) - 180}deg)`;
        }
      }
      v.marker.setPopupContent(popup);
      const from = v.marker.getLatLng();
      const to = L.latLng(m.lat, m.lng);
      if (followRef.current && !zoomingRef.current && (m.kind === "bus" || m.kind === "train") && !map.getBounds().pad(-0.3).contains(to)) map.panTo(to, { animate: true, duration: 0.8 });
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
        entry.marker.setLatLng([from.lat + (to.lat - from.lat) * k, from.lng + (to.lng - from.lng) * k]);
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
  }, [movingMarkers, onMarkerClick, close]);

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
    setFollow(false);
    const pts = polyline.length >= 2 ? polyline : markers.map((m) => [m.lat, m.lng] as [number, number]);
    if (pts.length >= 2) map.fitBounds(pts, { padding: [40, 40], maxZoom: 13 });
    else if (pts.length === 1) map.setView(pts[0]!, 12);
  };

  const locateVehicle = () => {
    const map = mapRef.current;
    if (!map) return;
    const target = focusPoint ?? (markers.find((m) => m.kind === "train" || m.kind.startsWith("bus")) ? [markers.find((m) => m.kind === "train" || m.kind.startsWith("bus"))!.lat, markers.find((m) => m.kind === "train" || m.kind.startsWith("bus"))!.lng] : null);
    if (!target) return;
    setFollow(true);
    // With the road's signals and bumps to show, go in close enough to see them.
    const go = () => {
      const z = Math.max(map.getZoom(), roadMarks?.length ? 17 : 12);
      if (z !== map.getZoom()) zoomingRef.current = true;
      map.setView(target as [number, number], z, { animate: true });
    };
    // Leaflet ignores a new view while it is still zooming (as when the page has just opened): go when it is done.
    if (zoomingRef.current) map.once("zoomend", () => setTimeout(go, 0));
    else go();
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

      {!!roadMarks?.length && (
        <div className="pointer-events-none absolute bottom-6 left-3 z-[400] flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-white/95 px-2.5 py-1.5 text-[11px] font-medium text-navy-900 shadow">
          {zoom >= MARK_ZOOM.B
            ? ([["S", "Signal"], ["B", "Speed bump"], ["T", "Toll"], ["L", "Rail crossing"]] as const)
                .filter(([k]) => roadMarks.some((m) => m.kind === k))
                .map(([k, name]) => (
                  <span key={k} className="inline-flex items-center gap-1.5">
                    <span className="inline-flex" dangerouslySetInnerHTML={{ __html: markHtml(k) }} />
                    {name}
                  </span>
                ))
            : "Zoom in to see signals and speed bumps"}
        </div>
      )}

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

