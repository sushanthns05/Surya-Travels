import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Crosshair, Maximize2, Minimize2, Route as RouteIcon } from "lucide-react";
import { COACH_KM, trackPointAt, TRAIN_COACHES, TRAIN_KM } from "@shared";
import type { DataMode } from "@/services/tracking";
import { bayPlace, drawStand, STAND_ZOOM, standScale, standSvg, type MapBusStand } from "./busStand3d";
import { boardPoint, drawnHead, drawStation, platformRange, stationBoard, type MapStation } from "./station3d";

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
  /** Its horn is being blown: rings of sound around it. */
  horn?: boolean;
  /** The bus stand it is halted at (its id): close up, the bus is drawn in its bay. */
  stand?: string;
}

/**
 * Something on the road or track itself. Roads: S traffic signal, B speed bump, T toll plaza, L railway level crossing.
 * Railways: RS signal, LC level crossing, BR bridge, TU tunnel.
 */
export interface MapRoadMark {
  id: string;
  kind: "S" | "B" | "T" | "L" | "RS" | "LC" | "BR" | "TU";
  /** RS: what the signal shows. LC: whether the gate is shut. */
  state?: "GREEN" | "YELLOW" | "RED" | "SHUT" | "OPEN";
  lat: number;
  lng: number;
  label: string;
}
/** Zoom from which each is drawn. */
const MARK_ZOOM: Record<MapRoadMark["kind"], number> = { T: 12, S: 14, L: 14, B: 15, RS: 13, LC: 14, BR: 15, TU: 15 };
/** Zoom from which the bus is drawn from above. */
const CLOSE_ZOOM = 16;

/** A train drawn to scale on its track, its coaches bending with every curve. */
export interface MapTrain {
  /** The track, and km along it at each point. */
  poly: [number, number][];
  cum: number[];
  /** Km along the track of the front of the train. */
  head: number;
}
/** Zoom from which the train is drawn to scale. */
const TRAIN_ZOOM = 14;
const metresPerPixel = (lat: number, zoom: number) => (156_543 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
/** Real coaches are 3.2 m wide; never thinner than can be seen. */
const trainWidth = (zoom: number, mPerPx: number) => Math.max(zoom >= 16 ? 12 : 9, 3.2 / mPerPx);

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
  /** A train on its real track: drawn to scale when zoomed in. */
  train?: MapTrain | null;
  /** Bridges and tunnels, drawn on the line when zoomed in. */
  trackSpans?: { kind: "BR" | "TU"; path: [number, number][] }[];
  /** Stations along the train's track: drawn as buildings when zoomed in. */
  stations?: MapStation[];
  /** Bus stands along the road: drawn with their bays, canopy and building when zoomed in. */
  busStands?: MapBusStand[];
}

const lamp = (color: string, on: boolean) => `<span style="width:6px;height:6px;border-radius:50%;background:${on ? color : "#475569"};${on ? `box-shadow:0 0 5px ${color}` : ""}"></span>`;
function markHtml(kind: MapRoadMark["kind"], red = false, state?: MapRoadMark["state"]): string {
  if (kind === "RS") {
    const s = state ?? "GREEN";
    return `<span style="display:inline-flex;flex-direction:column;align-items:center"><span style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;width:12px;height:26px;border-radius:6px;background:#0f172a;border:1.5px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.45)">${lamp("#22c55e", s === "GREEN")}${lamp("#fbbf24", s === "YELLOW")}${lamp("#ef4444", s === "RED")}</span><span style="width:2.5px;height:9px;background:#0f172a"></span></span>`;
  }
  if (kind === "LC") {
    const bar = (shut: boolean) => `<span style="position:absolute;left:3px;bottom:7px;width:24px;height:4px;border-radius:2px;border:1px solid #fff;background:repeating-linear-gradient(90deg,#dc2626 0 5px,#fff 5px 10px);transform-origin:left center;transform:rotate(${shut ? 0 : -62}deg);transition:transform 1.2s ease"></span>`;
    return `<span style="position:relative;display:inline-block;width:30px;height:28px"><span style="position:absolute;left:0;bottom:2px;width:6px;height:13px;border-radius:2px;background:#0f172a;border:1px solid #fff"></span>${bar(state === "SHUT")}</span>`;
  }
  if (kind === "BR" || kind === "TU")
    return `<span style="display:inline-block;padding:0 6px;border-radius:5px;background:${kind === "BR" ? "#0369a1" : "#44403c"};color:#fff;font:700 10px/1.6 system-ui,sans-serif;border:1.5px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4);white-space:nowrap">${kind === "BR" ? "Bridge" : "Tunnel"}</span>`;
  if (kind === "S")
    return `<span style="display:inline-flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;width:12px;height:26px;border-radius:4px;background:#0f172a;border:1.5px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.45)">${lamp("#ef4444", true)}${lamp("#fbbf24", !red)}${lamp("#22c55e", !red)}</span>`;
  if (kind === "B")
    return `<span style="display:inline-block;width:24px;height:9px;border-radius:5px 5px 2px 2px;background:repeating-linear-gradient(115deg,#facc15 0 5px,#111827 5px 10px);border:1.5px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.45)"></span>`;
  if (kind === "T")
    return `<span style="display:inline-block;padding:1px 6px;border-radius:5px;background:#1d4ed8;color:#fff;font:700 10px/1.5 system-ui,sans-serif;border:1.5px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)">TOLL</span>`;
  return `<span style="display:inline-grid;place-items:center;width:20px;height:20px;border-radius:4px;background:#fff;color:#dc2626;font:900 15px/1 system-ui,sans-serif;border:2px solid #dc2626;box-shadow:0 1px 4px rgba(0,0,0,.4)">&#10005;</span>`;
}
const MARK_SIZE: Record<MapRoadMark["kind"], [number, number]> = { S: [12, 26], B: [24, 9], T: [40, 18], L: [20, 20], RS: [12, 37], LC: [30, 28], BR: [44, 18], TU: [48, 18] };
/** Which point of each picture is at its place: signals stand beside the road or track. */
const MARK_ANCHOR = (kind: MapRoadMark["kind"]): [number, number] => {
  const [w, h] = MARK_SIZE[kind];
  if (kind === "S") return [-20, h / 2];
  if (kind === "RS") return [-12, h];
  if (kind === "LC") return [w / 2, h - 6];
  if (kind === "BR" || kind === "TU") return [w / 2, h + 14];
  return [w / 2, h / 2];
};
/** Sound spreading from a horn. */
const HORN_RINGS = [0, 0.4, 0.8].map((s) => `<span class="surya-horn" style="position:absolute;left:50%;top:50%;width:76px;height:76px;margin:-38px;border-radius:9999px;border:3px solid #f59e0b;pointer-events:none;animation-delay:${s}s"></span>`).join("");
/** The speed over a train drawn to scale. */
function createSpeedIcon(badge?: string, horn?: boolean): L.DivIcon {
  return L.divIcon({
    className: "surya-tracking-marker",
    html: (horn ? HORN_RINGS : "") + (badge ? `<span style="position:absolute;bottom:18px;left:0;transform:translateX(-50%);white-space:nowrap;background:#0f2744;color:#fff;font:700 12px/1.5 system-ui,sans-serif;padding:1px 9px;border-radius:9999px;border:2px solid #f59e0b;box-shadow:0 1px 5px rgba(0,0,0,.35)">${badge}</span>` : ""),
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

/** A bus seen from above, its front towards the top; the map turns it along the road. */
const BUS_TOP = `<svg width="20" height="46" viewBox="0 0 20 46"><rect x="1" y="1" width="18" height="44" rx="4" fill="#059669" stroke="#fff" stroke-width="1.6"/><path d="M3.4 6.5Q10 3.2 16.6 6.5L15.6 11H4.4Z" fill="#0f2744"/><rect x="4" y="40" width="12" height="2.6" rx="1" fill="#0f2744"/><rect x="5.5" y="15" width="9" height="6" rx="1.5" fill="#d1fae5"/><rect x="5.5" y="25" width="9" height="9" rx="1.5" fill="#34d399"/><circle cx="4" cy="3.4" r="1.2" fill="#fde68a"/><circle cx="16" cy="3.4" r="1.2" fill="#fde68a"/></svg>`;
/** The bus's side, below its roof: the same shape again and again, a pixel lower each time. */
const BUS_SIDES = `${Array.from({ length: 6 }, (_, i) => `drop-shadow(0 1px 0 ${i < 2 ? "#064e3b" : "#047857"})`).join(" ")} drop-shadow(0 3px 3px rgba(15,39,68,.45))`;
function createBusTopIcon(heading: number, scale: number, halted: boolean): L.DivIcon {
  return L.divIcon({
    className: "surya-tracking-marker",
    html: `<div style="position:relative;width:46px;height:46px;display:grid;place-items:center;transform:scale(${scale}) translateY(-5px);filter:${BUS_SIDES}">${halted ? "" : `<span class="surya-pulse" style="position:absolute;inset:6px;border-radius:9999px;border:3px solid #10b981"></span>`}<div class="surya-heading" style="position:relative;height:46px;transform:rotate(${heading}deg);transition:transform .8s linear">${BUS_TOP}</div></div>`,
    iconSize: [46, 46],
    iconAnchor: [23, 23],
  });
}

function createIcon(kind: MapMarker["kind"], badge?: string, pulse?: boolean, horn?: boolean): L.DivIcon {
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
    html: `<div style="position:relative;width:${s.size}px;height:${s.size}px">${horn ? HORN_RINGS : ""}${ring}<div style="position:relative;width:${s.size}px;height:${s.size}px;border-radius:${kind === "halt" ? "2px;transform:rotate(45deg)" : "9999px"};background:${s.bg};border:2.5px solid ${s.border};box-shadow:0 2px 8px rgba(15,39,68,0.35);display:flex;align-items:center;justify-content:center;font-size:${isEmoji ? 15 : 10}px;">${s.text}</div>${label}</div>`,
    iconSize: [s.size, s.size],
    iconAnchor: [s.size / 2, s.size / 2],
  });
}

let pulseStyleAdded = false;
function addPulseStyle() {
  if (pulseStyleAdded || typeof document === "undefined") return;
  pulseStyleAdded = true;
  const el = document.createElement("style");
  el.textContent = "@keyframes surya-pulse{0%{transform:scale(.8);opacity:.9}100%{transform:scale(1.9);opacity:0}}.surya-pulse{animation:surya-pulse 1.6s ease-out infinite}@keyframes surya-horn{0%{transform:scale(.25);opacity:1}100%{transform:scale(1.5);opacity:0}}.surya-horn{animation:surya-horn 1.2s ease-out infinite both}@media (prefers-reduced-motion: reduce){.surya-pulse,.surya-horn{animation:none}}";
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
  train,
  trackSpans,
  stations,
  busStands,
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
  const spansRef = useRef<L.LayerGroup | null>(null);
  const trainRef = useRef<{ group: L.LayerGroup; parts: L.Polyline[]; beam: L.Polygon; head: number; anim: number | null } | null>(null);
  const onTrack = Boolean(train);
  // The station clicked on: its roof is off, so the train standing inside can be seen.
  const [openStation, setOpenStation] = useState<string | null>(null);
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
    // The train is always above the rails and below the signs.
    map.createPane("train").style.zIndex = "450";
    map.createPane("station").style.zIndex = "440";
    map.createPane("stationRoof").style.zIndex = "460";
    // A bus stand's canopy is above the bus standing under it.
    map.createPane("standRoof").style.zIndex = "610";
    map.getPane("standRoof")!.style.pointerEvents = "none";
    for (const pane of ["train", "station", "stationRoof"]) map.getPane(pane)!.style.pointerEvents = "none";
    spansRef.current = L.layerGroup().addTo(map);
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
  const dotsRef = useRef(new Map<string, L.Marker>());
  const shownStations = useRef(new Map<string, L.LayerGroup>());
  const shownStands = useRef(new Map<string, L.LayerGroup>());
  const shownMarks = useRef(new Map<string, { marker: L.Marker; key: string }>());
  const vehiclesRef = useRef(new Map<string, { marker: L.Marker; anim: number | null; key: string; to?: L.LatLng }>());

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    dotsRef.current.clear();
    const bounds: [number, number][] = [];
    if (polyline.length >= 2) {
      roadRef.current = L.polyline(polyline, { color: "#0f2744", weight: 4, opacity: map.getZoom() >= CLOSE_ZOOM ? 0.45 : 0.85, smoothFactor: 0.6, dashArray: dataMode === "SCHEDULE" ? "8 6" : undefined }).addTo(layer);
      bounds.push(...polyline);
    }
    for (const m of staticMarkers) {
      if (!Number.isFinite(m.lat) || !Number.isFinite(m.lng)) continue;
      const marker = L.marker([m.lat, m.lng], { icon: createIcon(m.kind) }).addTo(layer);
      dotsRef.current.set(m.id, marker);
      if (stations?.some((x) => x.id === m.id) || busStands?.some((x) => x.id === m.id)) marker.on("click", () => openRef.current(m.id));
      else marker.bindPopup(`<strong>${m.label}</strong>${m.sublabel ? `<br/><span style="color:#475569;font-size:12px;">${m.sublabel}</span>` : ""}`);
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
      const z = map.getZoom();
      const view = map.getBounds().pad(0.2);
      const seen = new Set<string>();
      for (const m of z >= 12 ? roadMarks ?? [] : []) {
        if (z < MARK_ZOOM[m.kind] || !view.contains([m.lat, m.lng])) continue;
        seen.add(m.id);
        const red = m.id === redMark;
        const key = `${red}|${m.state ?? ""}|${m.label}`;
        const have = shownMarks.current.get(m.id);
        if (have?.key === key) continue;
        const icon = L.divIcon({ className: "surya-road-mark", html: markHtml(m.kind, red, m.state), iconSize: MARK_SIZE[m.kind], iconAnchor: MARK_ANCHOR(m.kind) });
        const popup = `<strong>${m.label}</strong>`;
        if (have) {
          have.marker.setIcon(icon).setPopupContent(popup);
          have.key = key;
        } else {
          const marker = L.marker([m.lat, m.lng], { icon, zIndexOffset: -500, title: m.label, alt: m.label }).bindPopup(popup).addTo(layer);
          shownMarks.current.set(m.id, { marker, key });
        }
      }
      for (const [id, v] of shownMarks.current) {
        if (seen.has(id)) continue;
        layer.removeLayer(v.marker);
        shownMarks.current.delete(id);
      }
    };
    draw();
    map.on("moveend", draw);
    return () => {
      map.off("moveend", draw);
    };
  }, [roadMarks, redMark]);

  // Close up the road under the line should be seen too; a railway is drawn as one, with its bridges and tunnels.
  const asRails = onTrack && zoom >= TRAIN_ZOOM;
  useEffect(() => {
    roadRef.current?.setStyle(asRails ? { opacity: 0.9, weight: 6, color: "#334155" } : { opacity: close ? 0.45 : 0.85, weight: 4, color: "#0f2744" });
    const layer = spansRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!asRails) return;
    for (const s of trackSpans ?? []) if (s.kind === "BR") L.polyline(s.path, { color: "#0369a1", weight: 14, opacity: 0.55, lineCap: "butt", interactive: false }).addTo(layer);
    if (polyline.length >= 2) {
      L.polyline(polyline, { color: "#334155", weight: 6, opacity: 1, interactive: false }).addTo(layer);
      L.polyline(polyline, { color: "#f8fafc", weight: 2.5, opacity: 0.95, dashArray: "9 9", lineCap: "butt", interactive: false }).addTo(layer);
    }
    for (const s of trackSpans ?? []) if (s.kind === "TU") L.polyline(s.path, { color: "#44403c", weight: 14, opacity: 0.6, dashArray: "3 4", lineCap: "butt", interactive: false }).addTo(layer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [close, asRails, trackSpans, staticKey]);

  const openRef = useRef<(id: string) => void>(() => undefined);
  openRef.current = (id) => {
    const map = mapRef.current;
    const stand = busStands?.find((x) => x.id === id);
    if (map && stand) {
      if (openStation === id && zoom >= STAND_ZOOM) {
        setOpenStation(null);
        return;
      }
      setOpenStation(id);
      setFollow(false);
      const z = Math.max(map.getZoom(), 17);
      if (z !== map.getZoom()) zoomingRef.current = true;
      map.setView(map.unproject(map.project([stand.lat, stand.lng], z).add(standSvg(stand, z, true, false).middle), z), z, { animate: true });
      return;
    }
    const st = stations?.find((x) => x.id === id);
    if (!map || !st || !train) return;
    if (openStation === id && asRails) {
      setOpenStation(null);
      return;
    }
    setOpenStation(id);
    setFollow(false);
    const [from, to] = platformRange(st, train.cum[train.cum.length - 1] ?? 0);
    const z = Math.max(map.getZoom(), 17);
    if (z !== map.getZoom()) zoomingRef.current = true;
    // A little above the middle, so the legend below does not cover its name board and times.
    const middle = map.project(trackPointAt(train.poly, train.cum, (from + to) / 2) as [number, number], z).add([0, map.getSize().y * 0.12]);
    map.setView(map.unproject(middle, z), z, { animate: true });
  };
  // Stations close up: buildings, platforms and a roof over the train, in place of the dots.
  const stationsKey = JSON.stringify(stations ?? []);
  const poly = train?.poly;
  const cum = train?.cum;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !asRails || !poly || !cum || !stations?.length) return;
    const shown = shownStations.current;
    const dots = dotsRef.current;
    const mPerPx = metresPerPixel(poly[0]![0], zoom);
    const width = trainWidth(zoom, mPerPx);
    const draw = () => {
      const view = map.getBounds().pad(0.4);
      for (const st of stations) {
        const seen = view.contains(trackPointAt(poly, cum, st.at) as [number, number]);
        const open = st.id === openStation;
        // Gone from the screen: its roof goes back on.
        if (open && !zoomingRef.current && !map.getBounds().contains(trackPointAt(poly, cum, platformRange(st, cum[cum.length - 1] ?? 0)[0]) as [number, number]) && !seen) setOpenStation(null);
        const have = shown.get(st.id);
        if (seen === Boolean(have)) continue;
        if (have) {
          have.remove();
          shown.delete(st.id);
          continue;
        }
        const click = () => openRef.current(st.id);
        const g = drawStation(st, poly, cum, zoom, mPerPx, width, open, click);
        dotsRef.current.get(st.id)?.setOpacity(0);
        const board = L.marker(boardPoint(st, poly, cum, mPerPx, width), { icon: stationBoard(st, open), title: open ? "Close the station" : `See inside ${st.name}`, alt: st.name });
        board.on("click", click);
        g.addLayer(board);
        shown.set(st.id, g.addTo(map));
      }
    };
    draw();
    map.on("moveend", draw);
    return () => {
      map.off("moveend", draw);
      for (const g of shown.values()) g.remove();
      shown.clear();
      for (const d of dots.values()) d.setOpacity(1);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asRails, zoom, stationsKey, poly, cum, staticKey, openStation]);

  // Bus stands close up, in place of the dots.
  const standsKey = JSON.stringify(busStands ?? []);
  const nearStands = zoom >= STAND_ZOOM;
  const haltedAt = movingMarkers.find((m) => m.kind === "bus" && m.stand)?.stand ?? null;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !nearStands || !busStands?.length) return;
    const shown = shownStands.current;
    const dots = dotsRef.current;
    const draw = () => {
      const view = map.getBounds().pad(0.6);
      for (const s of busStands) {
        const seen = view.contains([s.lat, s.lng]);
        const open = s.id === openStation;
        // Gone from the screen: its roof goes back on.
        if (open && !seen && !zoomingRef.current) setOpenStation(null);
        const have = shown.get(s.id);
        if (seen === Boolean(have)) continue;
        if (have) {
          have.remove();
          shown.delete(s.id);
          continue;
        }
        dots.get(s.id)?.setOpacity(0);
        shown.set(s.id, drawStand(s, zoom, open, s.id === haltedAt, () => openRef.current(s.id)).addTo(map));
      }
    };
    draw();
    map.on("moveend", draw);
    return () => {
      map.off("moveend", draw);
      for (const g of shown.values()) g.remove();
      shown.clear();
      for (const d of dots.values()) d.setOpacity(1);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nearStands, zoom, standsKey, staticKey, openStation, haltedAt]);

  // The train itself, to scale: an engine and its coaches, each laid on the track, moving evenly between positions.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const t = trainRef.current;
    if (!train || !asRails) {
      if (t) {
        if (t.anim !== null) cancelAnimationFrame(t.anim);
        t.group.remove();
        trainRef.current = null;
      }
      return;
    }
    const { poly, cum } = train;
    const total = cum[cum.length - 1] ?? 0;
    const mPerPx = metresPerPixel(poly[0]![0], zoom);
    const w = trainWidth(zoom, mPerPx);
    const place = (parts: L.Polyline[], beam: L.Polygon, head: number) => {
      const at = (len: number) => trackPointAt(poly, cum, len) as [number, number];
      const h = Math.min(total, Math.max(0, drawnHead(head)));
      const gap = Math.min(0.0045, (mPerPx * 2.5) / 1000 + 0.001);
      const car = (i: number): [number, number][] => {
        const front = h - i * COACH_KM;
        const n = 4;
        return Array.from({ length: n + 1 }, (_, k) => at(front - ((COACH_KM - gap) * k) / n));
      };
      const engine = car(0);
      const coaches = zoom >= 16 ? Array.from({ length: TRAIN_COACHES }, (_, i) => car(i + 1)) : [Array.from({ length: 41 }, (_, k) => at(h - COACH_KM - ((TRAIN_KM - COACH_KM) * k) / 40))];
      parts[0]!.setLatLngs([engine, ...coaches]);
      parts[1]!.setLatLngs(coaches);
      parts[2]!.setLatLngs(coaches);
      parts[3]!.setLatLngs(engine);
      parts[4]!.setLatLngs([engine[1]!, engine[3]!]);
      const p = at(h);
      const q = at(h - 0.02);
      const kx = 111.32 * Math.cos((p[0] * Math.PI) / 180);
      const [ey, ex] = [(p[0] - q[0]) * 110.54, (p[1] - q[1]) * kx];
      const d = Math.hypot(ex, ey) || 1;
      const [ux, uy] = [ex / d, ey / d];
      const far = Math.max(0.09, (mPerPx * 46) / 1000);
      const wide = far * 0.24;
      const point = (f: number, s: number): [number, number] => [p[0] + (uy * f - ux * s) / 110.54, p[1] + (ux * f + uy * s) / kx];
      beam.setLatLngs([p, point(far, wide), point(far, -wide)]);
    };
    let now = t;
    if (!now) {
      const group = L.layerGroup().addTo(map);
      const beam = L.polygon([], { stroke: false, fillColor: "#fde047", fillOpacity: 0.4, interactive: false, pane: "train" }).addTo(group);
      const line = (color: string, cap: "butt" | "round") => L.polyline([], { color, opacity: 1, lineCap: cap, interactive: false, pane: "train" }).addTo(group);
      now = trainRef.current = { group, beam, parts: [line("#ffffff", "butt"), line("#0f2744", "butt"), line("#fbbf24", "butt"), line("#dc2626", "butt"), line("#fde68a", "round")], head: train.head, anim: null };
    }
    const it = now;
    [w + 4, w, Math.max(1.5, w * 0.22), w, w * 0.4].forEach((x, i) => it.parts[i]!.setStyle({ weight: x }));
    if (it.anim !== null) cancelAnimationFrame(it.anim);
    const from = it.head;
    const to = train.head;
    const still = Math.abs(to - from) < 1e-6 || Math.abs(to - from) > 1 || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    it.head = still ? to : from;
    place(it.parts, it.beam, it.head);
    it.anim = null;
    if (still) return;
    const start = performance.now();
    const step = (ts: number) => {
      const k = Math.min(1, Math.max(0, (ts - start) / ANIMATION_MS));
      it.head = from + (to - from) * k;
      place(it.parts, it.beam, it.head);
      it.anim = k < 1 ? requestAnimationFrame(step) : null;
    };
    it.anim = requestAnimationFrame(step);
  }, [train, asRails, zoom]);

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
      const toScale = asRails && m.kind === "train";
      // Halted at a stand: in its bay, facing the platform.
      const stand = fromAbove && m.stand ? busStands?.find((s) => s.id === m.stand) : undefined;
      const bay = stand ? bayPlace(stand, zoom, metresPerPixel(stand.lat, zoom)) : null;
      const heading = bay?.heading ?? m.heading ?? 0;
      // The speed sits over the front of the train as it is drawn.
      const front = toScale && train ? (trackPointAt(train.poly, train.cum, Math.min(train.cum[train.cum.length - 1] ?? 0, drawnHead(train.head))) as [number, number]) : bay ? ([bay.lat, bay.lng] as [number, number]) : ([m.lat, m.lng] as [number, number]);
      const icon = () => (toScale ? createSpeedIcon(m.badge, m.horn) : fromAbove ? createBusTopIcon(heading, standScale(zoom), Boolean(bay)) : createIcon(m.kind, m.badge, m.pulse, m.horn));
      const key = `${m.kind}|${m.badge ?? ""}|${m.pulse ? 1 : 0}${m.horn ? "h" : ""}|${toScale ? 2 : fromAbove ? 1 : 0}|${fromAbove ? standScale(zoom) : ""}`;
      const popup = `<strong>${m.label}</strong>${m.sublabel ? `<br/><span style="color:#475569;font-size:12px;">${m.sublabel}</span>` : ""}`;
      let v = vehiclesRef.current.get(m.id);
      if (!v) {
        const marker = L.marker(front, { icon: icon(), zIndexOffset: 1000 }).addTo(map);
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
          el.style.transform = `rotate(${was + ((((heading - was) % 360) + 540) % 360) - 180}deg)`;
        }
      }
      v.marker.setPopupContent(popup);
      const from = v.marker.getLatLng();
      const to = L.latLng(front);
      if (followRef.current && !zoomingRef.current && (m.kind === "bus" || m.kind === "train") && !map.getBounds().pad(-0.3).contains(to)) map.panTo(to, { animate: true, duration: 0.8 });
      if (from.equals(to)) continue;
      // Already turning into this bay.
      if (bay && v.anim !== null && v.to?.equals(to)) continue;
      v.to = to;
      const glideMs = bay ? 2400 : ANIMATION_MS;
      if (v.anim !== null) cancelAnimationFrame(v.anim);
      const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (reduce || from.distanceTo(to) > 50_000) {
        v.marker.setLatLng(to);
        continue;
      }
      const start = performance.now();
      const entry = v;
      const step = (t: number) => {
        const k = Math.min(1, (t - start) / glideMs);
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
  }, [movingMarkers, onMarkerClick, close, asRails, train, zoom, busStands]);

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
      const z = Math.max(map.getZoom(), onTrack ? 16 : roadMarks?.length ? 17 : 12);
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
          {zoom >= (onTrack ? TRAIN_ZOOM : MARK_ZOOM.B)
            ? ([["S", "Signal"], ["B", "Speed bump"], ["T", "Toll"], ["L", "Rail crossing"], ["RS", "Signal"], ["LC", "Level crossing"], ["BR", "Bridge"], ["TU", "Tunnel"]] as const)
                .filter(([k]) => roadMarks.some((m) => m.kind === k))
                .map(([k, name]) => (
                  <span key={k} className="inline-flex items-center gap-1.5">
                    <span className="inline-flex" dangerouslySetInnerHTML={{ __html: markHtml(k) }} />
                    {name}
                  </span>
                ))
            : onTrack
              ? "Click a station to see inside, or zoom in to see the train"
              : busStands?.length
                ? "Click a bus stand to see inside, or zoom in to see signals and speed bumps"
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

