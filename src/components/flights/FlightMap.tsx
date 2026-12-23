/**
 * World map on MapLibre GL JS with OpenFreeMap tiles (© OpenMapTiles, data from OpenStreetMap). Aircraft are drawn only
 * where the provider reported them and jump to each new report: nothing is moved along a guessed path.
 */
import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MlMap } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { Globe2, Map as MapIcon } from "lucide-react";
import type { Freshness } from "@shared/flights";
import { tr } from "@/i18n";
import { greatCircle, unwrap } from "./geo";

maplibregl.setWorkerUrl(workerUrl);

export interface PlaneMark { id: string; lat: number; lon: number; heading: number | null; label: string; freshness: Freshness }
export interface AirportMark { code: string; name: string; lat: number; lon: number }
export interface MapLines {
  /** Reported positions, in order. */
  flown?: [number, number][];
  /** The route filed with air traffic control. */
  filed?: [number, number][];
  /** Shortest line between two airports: a guide for the eye, not the way flown. */
  direct?: [[number, number], [number, number]];
}
const COLOR: Record<Freshness, string> = { LIVE: "#1d4ed8", RECENT: "#d97706", OLD: "#667085", ESTIMATED: "#a16207" };
const EMPTY = { type: "FeatureCollection" as const, features: [] };

function planeIcon(color: string): ImageData {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  g.translate(32, 32);
  g.scale(2.3, 2.3);
  g.fillStyle = color;
  g.strokeStyle = "#ffffff";
  g.lineWidth = 1.2;
  g.fill(new Path2D("M0-12c-1 0-1.6 1.2-1.6 3v5L-11 2v2.4l9.4-2.6v5.4L-4.4 9.4V11L0 9.8 4.4 11V9.4L1.6 7.2V1.8L11 4.4V2L1.6-4v-5c0-1.8-.6-3-1.6-3z"));
  g.stroke(new Path2D("M0-12c-1 0-1.6 1.2-1.6 3v5L-11 2v2.4l9.4-2.6v5.4L-4.4 9.4V11L0 9.8 4.4 11V9.4L1.6 7.2V1.8L11 4.4V2L1.6-4v-5c0-1.8-.6-3-1.6-3z"));
  return g.getImageData(0, 0, 64, 64);
}

export default function FlightMap({ style, planes = [], airports = [], lines, selected, onSelect, onMove, className, focus }: { style: string; planes?: PlaneMark[]; airports?: AirportMark[]; lines?: MapLines; selected?: string | null; onSelect?: (id: string) => void; onMove?: (box: [number, number, number, number], zoom: number) => void; className?: string; focus?: { key: string; points: [number, number][] } }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [globe, setGlobe] = useState(true);
  const calls = useRef({ onSelect, onMove });
  useEffect(() => { calls.current = { onSelect, onMove }; });

  useEffect(() => {
    if (!el.current) return;
    let m: MlMap;
    try {
      m = new maplibregl.Map({ container: el.current, style, center: [78, 22], zoom: 2.2, attributionControl: { compact: true } });
    } catch {
      setFailed(true); // no WebGL on this device
      return;
    }
    map.current = m;
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    m.addControl(new maplibregl.FullscreenControl(), "top-right");
    m.on("load", () => {
      m.setProjection({ type: "globe" });
      for (const [k, c] of Object.entries(COLOR)) m.addImage(`plane-${k}`, planeIcon(c), { pixelRatio: 2 });
      for (const s of ["direct", "filed", "flown", "airports", "planes"]) m.addSource(s, { type: "geojson", data: EMPTY });
      m.addLayer({ id: "direct", type: "line", source: "direct", paint: { "line-color": "#667085", "line-width": 1.5, "line-dasharray": [2, 3] } });
      m.addLayer({ id: "filed", type: "line", source: "filed", paint: { "line-color": "#d97706", "line-width": 2, "line-dasharray": [3, 2] } });
      m.addLayer({ id: "flown", type: "line", source: "flown", paint: { "line-color": "#1d4ed8", "line-width": 3 } });
      m.addLayer({ id: "airports", type: "circle", source: "airports", paint: { "circle-radius": 5, "circle-color": "#142b4a", "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 } });
      m.addLayer({ id: "airport-names", type: "symbol", source: "airports", layout: { "text-field": ["get", "code"], "text-font": ["Noto Sans Bold"], "text-size": 12, "text-offset": [0, 1.1], "text-anchor": "top" }, paint: { "text-color": "#142b4a", "text-halo-color": "#ffffff", "text-halo-width": 1.5 } });
      m.addLayer({ id: "chosen", type: "circle", source: "planes", filter: ["get", "chosen"], paint: { "circle-radius": 20, "circle-color": "#fbbf24", "circle-opacity": 0.45 } });
      m.addLayer({ id: "planes", type: "symbol", source: "planes", layout: { "icon-image": ["concat", "plane-", ["get", "freshness"]], "icon-rotate": ["get", "heading"], "icon-rotation-alignment": "map", "icon-allow-overlap": true, "text-field": ["step", ["zoom"], "", 5, ["get", "label"]], "text-font": ["Noto Sans Bold"], "text-size": 11, "text-offset": [0, 1.7], "text-optional": true }, paint: { "text-color": "#202938", "text-halo-color": "#ffffff", "text-halo-width": 1.5 } });
      m.on("click", "planes", (e) => { const id = e.features?.[0]?.properties?.id; if (id) calls.current.onSelect?.(String(id)); });
      m.on("click", "airports", (e) => { const f = e.features?.[0]; if (f) new maplibregl.Popup().setLngLat(e.lngLat).setText(`${f.properties.name} (${f.properties.code})`).addTo(m); });
      for (const l of ["planes", "airports"]) { m.on("mouseenter", l, () => { m.getCanvas().style.cursor = "pointer"; }); m.on("mouseleave", l, () => { m.getCanvas().style.cursor = ""; }); }
      setReady(true);
    });
    const moved = () => { const b = m.getBounds(); calls.current.onMove?.([b.getSouth(), b.getWest(), b.getNorth(), b.getEast()], m.getZoom()); };
    m.on("moveend", moved);
    return () => { map.current = null; setReady(false); m.remove(); };
  }, [style]);

  useEffect(() => { if (ready) map.current?.setProjection({ type: globe ? "globe" : "mercator" }); }, [globe, ready]);
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    (m.getSource("planes") as GeoJSONSource).setData({ type: "FeatureCollection", features: planes.map((p) => ({ type: "Feature", geometry: { type: "Point", coordinates: [p.lon, p.lat] }, properties: { id: p.id, label: p.label, heading: p.heading ?? 0, freshness: p.freshness, chosen: p.id === selected } })) });
  }, [planes, selected, ready]);
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    (m.getSource("airports") as GeoJSONSource).setData({ type: "FeatureCollection", features: airports.map((a) => ({ type: "Feature", geometry: { type: "Point", coordinates: [a.lon, a.lat] }, properties: { code: a.code, name: a.name } })) });
  }, [airports, ready]);
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    const put = (id: string, line: [number, number][] | undefined) => (m.getSource(id) as GeoJSONSource).setData(line && line.length > 1 ? { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: unwrap(line) } } : EMPTY);
    put("flown", lines?.flown);
    put("filed", lines?.filed);
    put("direct", lines?.direct && greatCircle(...lines.direct));
  }, [lines, ready]);
  const focusKey = focus?.key;
  useEffect(() => {
    const m = map.current;
    if (!ready || !m || !focus?.points.length) return;
    const pts = unwrap(focus.points);
    if (pts.length === 1) return void m.jumpTo({ center: pts[0]!, zoom: Math.max(m.getZoom(), 5) });
    const b = new maplibregl.LngLatBounds(pts[0]!, pts[0]!);
    pts.forEach((p) => b.extend(p));
    m.fitBounds(b, { padding: 70, maxZoom: 9, duration: 0 });
    // Only when there is something new to look at, not at every refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey, ready]);

  if (failed) return <div className={`grid place-items-center bg-canvas p-6 text-center text-sm text-muted ${className ?? ""}`}>{tr("This device cannot show the map. The flight details are still available.")}</div>;
  return (
    <div className={`relative ${className ?? ""}`}>
      <div ref={el} className="size-full" role="region" aria-label={tr("Flight map")} />
      <button type="button" onClick={() => setGlobe((g) => !g)} className="absolute left-3 top-3 z-10 inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-2 text-xs font-semibold shadow">{globe ? <MapIcon className="size-4" /> : <Globe2 className="size-4" />}{globe ? tr("Flat map") : tr("Globe")}</button>
    </div>
  );
}
