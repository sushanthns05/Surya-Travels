/**
 * One aircraft in 3D on top of the map. It stands exactly where the last report put it. When a new report comes, it
 * moves over from the old place to the new one; a replay follows the reported positions in order. It never runs ahead.
 */
import * as THREE from "three";
import type { Map as MlMap } from "maplibre-gl";
import { greatCircle } from "../geo";
import { buildAircraft, dispose } from "./aircraft";

export interface Spot { lat: number; lon: number; heading: number | null; trend: "climbing" | "descending" | "level" | null }
const R = Math.PI / 180;
export function bearing(a: Pick<Spot, "lat" | "lon">, b: Pick<Spot, "lat" | "lon">): number {
  const d = (b.lon - a.lon) * R;
  const y = Math.sin(d) * Math.cos(b.lat * R);
  const x = Math.cos(a.lat * R) * Math.sin(b.lat * R) - Math.sin(a.lat * R) * Math.cos(b.lat * R) * Math.cos(d);
  return ((Math.atan2(y, x) / R) + 360) % 360;
}
/** The place a share of the way between two reports. */
export function between(a: Spot, b: Spot, share: number): Spot {
  const [lon, lat] = greatCircle([a.lon, a.lat], [b.lon, b.lat], 100)[Math.round(share * 100)] ?? [b.lon, b.lat];
  const [h0, h1] = [a.heading ?? bearing(a, b), b.heading ?? bearing(a, b)];
  const turn = ((h1 - h0 + 540) % 360) - 180;
  return { lat, lon, heading: (h0 + turn * share + 360) % 360, trend: b.trend };
}

export function planeOnMap(map: MlMap, livery: string | null) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const canvas = renderer.domElement;
  Object.assign(canvas.style, { position: "absolute", inset: "0", pointerEvents: "none" });
  map.getCanvasContainer().append(canvas);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight("#ffffff", "#7488a3", 1.5));
  const sun = new THREE.DirectionalLight("#ffffff", 1.5);
  sun.position.set(-60, 90, 200);
  scene.add(sun);
  const plane = buildAircraft(livery);
  plane.gear.visible = false;
  plane.group.matrixAutoUpdate = false;
  scene.add(plane.group);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -500, 500);
  const quiet = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let at: Spot | null = null;
  let frame = 0;
  let steps: { spots: Spot[]; start: number; ms: number; done?: () => void } | null = null;

  const draw = () => {
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    if (canvas.clientWidth !== w || canvas.clientHeight !== h) {
      renderer.setSize(w, h);
      Object.assign(camera, { left: -w / 2, right: w / 2, top: h / 2, bottom: -h / 2 });
      camera.updateProjectionMatrix();
    }
    plane.group.visible = !!at;
    if (at) {
      const p = map.project([at.lon, at.lat]);
      // On the far side of the globe the map gives a point that does not lead back to the same place.
      const back = map.unproject(p);
      plane.group.visible = Math.abs(back.lat - at.lat) < 3 && Math.abs(((back.lng - at.lon + 540) % 360) - 180) < 3;
      const scale = 1.9 + Math.max(0, Math.min(1, (map.getZoom() - 3) / 6)) * 0.7;
      const climb = at.trend === "climbing" ? 0.12 : at.trend === "descending" ? -0.08 : 0;
      const turn = (90 - (at.heading ?? 0) + map.getBearing()) * R;
      plane.group.matrix
        .makeTranslation(p.x - w / 2, h / 2 - p.y, 0)
        .multiply(new THREE.Matrix4().makeRotationX(-map.getPitch() * R))
        .multiply(new THREE.Matrix4().makeRotationZ(turn))
        .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2))
        .multiply(new THREE.Matrix4().makeRotationZ(climb))
        .scale(new THREE.Vector3(scale, scale, scale));
      plane.group.matrixWorldNeedsUpdate = true;
    }
    plane.tick(performance.now() / 1000, true);
    renderer.render(scene, camera);
  };
  const move = () => {
    if (!steps) return;
    const n = steps.spots.length - 1;
    const x = Math.min(1, (performance.now() - steps.start) / steps.ms) * n;
    const i = Math.min(n - 1, Math.floor(x));
    at = between(steps.spots[i]!, steps.spots[i + 1]!, x - i);
    draw();
    if (x >= n) {
      const { done } = steps;
      steps = null;
      done?.();
    } else frame = requestAnimationFrame(move);
  };
  const go = (spots: Spot[], ms: number, done?: () => void) => {
    cancelAnimationFrame(frame);
    steps = { spots, start: performance.now(), ms, done };
    move();
  };
  map.on("render", draw);
  return {
    show(next: Spot | null) {
      if (steps?.done) return; // a replay is running
      if (next && at && !quiet && (next.lat !== at.lat || next.lon !== at.lon)) return go([at, next], 4000);
      cancelAnimationFrame(frame);
      steps = null;
      at = next;
      draw();
    },
    replay(spots: Spot[], done: () => void) {
      if (spots.length < 2) return done();
      go(spots, Math.min(30_000, 6000 + spots.length * 150), done);
    },
    stop(next: Spot | null) {
      cancelAnimationFrame(frame);
      steps = null;
      at = next;
      draw();
    },
    remove() {
      cancelAnimationFrame(frame);
      map.off("render", draw);
      dispose(scene);
      renderer.dispose();
      canvas.remove();
    },
  };
}
