/** Outdoor map of an airport; with Mapbox set up, its own indoor floors where Mapbox has them. No layout is drawn by us. */
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Spinner } from "@/components/common/ui";
import type { Airport, FlightConfig } from "@shared/flights";
import { tr } from "@/i18n";

const FlightMap = lazy(() => import("./FlightMap"));
export function AirportMap({ airport, map }: { airport: Airport; map: FlightConfig["map"] }) {
  const [noMapbox, setNoMapbox] = useState(false);
  if (map.provider === "mapbox" && map.mapboxToken && !noMapbox) return <MapboxIndoor airport={airport} token={map.mapboxToken} onFail={() => setNoMapbox(true)} />;
  return <Suspense fallback={<Spinner />}><FlightMap tilt style={map.style} className="h-96 overflow-hidden rounded-xl border border-line" airports={[{ code: airport.iata, name: airport.name, lat: airport.lat, lon: airport.lon }]} focus={{ key: airport.iata, points: [[airport.lon - 0.03, airport.lat - 0.02], [airport.lon + 0.03, airport.lat + 0.02]] }} /></Suspense>;
}
function MapboxIndoor({ airport, token, onFail }: { airport: Airport; token: string; onFail: () => void }) {
  const el = useRef<HTMLDivElement>(null);
  const fail = useRef(onFail);
  useEffect(() => { fail.current = onFail; });
  useEffect(() => {
    let off = false;
    let remove = () => {};
    void Promise.all([import("mapbox-gl"), import("mapbox-gl/dist/mapbox-gl.css")]).then(([m]) => {
      if (off || !el.current) return;
      const gl = m.default;
      gl.accessToken = token;
      const map = new gl.Map({ container: el.current, style: "mapbox://styles/mapbox/standard", center: [airport.lon, airport.lat], zoom: 16.2, config: { basemap: { showIndoor: true } } });
      map.addControl(new gl.NavigationControl());
      map.addControl(new gl.IndoorControl());
      map.on("error", (e) => { if ([401, 403].includes((e.error as { status?: number }).status ?? 0)) fail.current(); });
      remove = () => map.remove();
    }).catch(() => fail.current());
    return () => { off = true; remove(); };
  }, [airport, token]);
  return <div><div ref={el} className="h-96 overflow-hidden rounded-xl border border-line" role="region" aria-label={tr("Airport map")} /><p className="mt-2 text-xs text-muted">{tr("Floors appear only at airports where the map provider has them. Zoom in to choose a floor.")}</p></div>;
}
