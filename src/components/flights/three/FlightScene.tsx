/**
 * The aircraft in 3D. What it does comes from reports: standing at the gate, driving, or flying at the reported speed,
 * height and climb. The surroundings are a drawing, and the page says so.
 */
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { tr } from "@/i18n";
import { buildAircraft, dispose, STAND_HEIGHT } from "./aircraft";
import { buildAirport, STAND, TAXI } from "./airport";
import { sunHeight } from "./sun";

export interface SceneFlight {
  /** Painted on the aircraft; null draws a plain one. */
  livery: string | null;
  phase: "gate" | "taxi" | "air";
  speedKt: number | null;
  altitudeFt: number | null;
  climb: "climbing" | "descending" | "level" | null;
  place: { lat: number; lon: number } | null;
}
export type SceneView = "air" | "airport";

function skyColors(height: number): { top: string; low: string; light: number } {
  if (height > 8) return { top: "#3f8fd6", low: "#dcefff", light: 1 };
  if (height > -4) return { top: "#4a6fa5", low: "#ffc48a", light: 0.7 };
  return { top: "#0b1d3a", low: "#3b5a86", light: 0.55 };
}
function cloudTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  for (let i = 0; i < 16; i++) {
    const [x, y, r] = [70 + ((i * 47) % 116), 104 + ((i * 29) % 56), 28 + ((i * 13) % 34)];
    const p = g.createRadialGradient(x, y, 0, x, y, r);
    p.addColorStop(0, "rgba(255,255,255,.55)");
    p.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = p;
    g.fillRect(0, 0, 256, 256);
  }
  return new THREE.CanvasTexture(c);
}

export default function FlightScene({ flight, view, now, className }: { flight: SceneFlight; view: SceneView; now: number; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const live = useRef(flight);
  useEffect(() => { live.current = flight; });
  const { livery } = flight;
  // Light changes slowly: a new scene for each quarter of an hour would be waste.
  const place = flight.place;
  const tone = place ? Math.round(sunHeight(now, place.lat, place.lon) / 4) * 4 : 30;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "low-power" });
    } catch {
      setFailed(true);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = view === "airport";
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    el.append(renderer.domElement);
    const sky = skyColors(tone);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(sky.low);
    scene.fog = new THREE.Fog(sky.low, view === "air" ? 220 : 380, view === "air" ? 900 : 900);
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(1000, 32, 16),
      new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { a: { value: new THREE.Color(sky.top) }, b: { value: new THREE.Color(sky.low) } }, vertexShader: "varying vec3 p; void main(){ p = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }", fragmentShader: "uniform vec3 a; uniform vec3 b; varying vec3 p; void main(){ gl_FragColor = vec4(mix(b, a, smoothstep(-.05, .6, p.y)), 1.); }" }),
    );
    scene.add(dome, new THREE.HemisphereLight(sky.top, view === "air" ? "#dfe8f2" : "#8fa07f", 1.6 * sky.light + 0.6));
    // By night the same lamp stands in for the moon and the airport's floodlights.
    const sun = new THREE.DirectionalLight(tone > -4 ? "#fff3dd" : "#cfe0ff", 3.2 * sky.light);
    sun.position.set(70, 110, 80);
    if (view === "airport") {
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      Object.assign(sun.shadow.camera, { left: -150, right: 150, top: 110, bottom: -110, far: 420 });
      sun.shadow.bias = -0.0006;
    }
    scene.add(sun);
    const camera = new THREE.PerspectiveCamera(42, 1, 1, 2200);
    const controls = new OrbitControls(camera, renderer.domElement);
    Object.assign(controls, { enablePan: false, enableZoom: false, enableDamping: true, maxPolarAngle: view === "airport" ? 1.45 : 2.2, minPolarAngle: 0.35 });
    // A finger moving up or down still scrolls the page.
    renderer.domElement.style.touchAction = "pan-y";

    const plane = buildAircraft(livery, tone <= -4);
    scene.add(plane.group);
    const clouds: THREE.Sprite[] = [];
    if (view === "air") {
      plane.gear.visible = false;
      camera.position.set(34, 13, 44);
      const map = cloudTexture();
      for (let i = 0; i < 64; i++) {
        const c = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, opacity: 0.55 + ((i * 7) % 5) / 14, color: tone > 8 ? "#ffffff" : tone > -4 ? "#ffdcc2" : "#8ea6c8" }));
        const s = 60 + ((i * 31) % 90);
        c.scale.set(s * 1.7, s, 1);
        c.position.set(((i * 97) % 1100) - 550, 0, ((i * 59) % 640) - 320);
        c.userData.up = ((i * 23) % 40) - 20;
        clouds.push(c);
        scene.add(c);
      }
    } else {
      scene.add(buildAirport(tone <= -4));
      camera.position.set(52, 25, 72);
      controls.target.set(STAND.x, 5, 6);
    }

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const size = () => {
      const [w, h] = [el.clientWidth, el.clientHeight];
      if (!w || !h) return;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.fov = w < h * 1.2 ? 58 : 42;
      camera.updateProjectionMatrix();
    };
    size();
    const watchSize = new ResizeObserver(() => { size(); draw(performance.now()); });
    let shown = true;
    let frame = 0;
    let last = performance.now();
    let t = 0;
    let drive = 0;
    const draw = (stamp: number) => {
      const dt = still ? 0 : Math.min(0.05, (stamp - last) / 1000);
      last = stamp;
      t += dt;
      const f = live.current;
      if (view === "air") {
        // One scene metre for each eight real ones, so that the movement can be followed by eye.
        const v = ((f.speedKt ?? 420) * 0.5144) / 8;
        const tilt = f.climb === "climbing" ? 0.13 : f.climb === "descending" ? -0.06 : 0.025;
        plane.group.rotation.z += (tilt - plane.group.rotation.z) * Math.min(1, dt * 1.5 || 1);
        plane.group.rotation.x = Math.sin(t * 0.45) * 0.02;
        plane.group.position.y = Math.sin(t * 0.7) * 0.3;
        // Above about 12,000 feet most clouds lie below.
        const level = f.altitudeFt === null || f.altitudeFt > 12_000 ? -62 : 34;
        for (const c of clouds) {
          c.position.x -= v * dt * 1.6;
          if (c.position.x < -560) c.position.x += 1120;
          c.position.y = level + c.userData.up;
        }
        plane.tick(t, true);
      } else if (f.phase === "taxi") {
        plane.group.visible = true;
        drive = (drive + dt * 7) % (TAXI.to - TAXI.from);
        plane.group.position.set(TAXI.from + drive, STAND_HEIGHT, TAXI.z);
        plane.group.rotation.y = 0;
        controls.target.set(plane.group.position.x, 5, TAXI.z - 12);
        camera.position.x += dt * 7;
        if (drive < dt * 7 || Math.abs(camera.position.x - plane.group.position.x) > 90) camera.position.set(plane.group.position.x + 44, 22, TAXI.z + 58);
        plane.tick(t, true);
      } else {
        // An aircraft reported in the air is not at the airport any more.
        plane.group.visible = f.phase === "gate";
        plane.group.position.set(STAND.x, STAND_HEIGHT, STAND.z);
        plane.group.rotation.y = STAND.turn;
        plane.tick(t, false);
      }
      controls.update();
      renderer.render(scene, camera);
    };
    const loop = (stamp: number) => {
      draw(stamp);
      frame = requestAnimationFrame(loop);
    };
    const run = () => {
      cancelAnimationFrame(frame);
      last = performance.now();
      if (shown && !document.hidden && !still) frame = requestAnimationFrame(loop);
      else draw(last);
    };
    if (still) controls.addEventListener("change", () => renderer.render(scene, camera));
    // Nothing is drawn while nobody can see it.
    const seen = new IntersectionObserver(([e]) => { shown = !!e?.isIntersecting; run(); });
    seen.observe(el);
    watchSize.observe(el);
    document.addEventListener("visibilitychange", run);
    run();
    return () => {
      cancelAnimationFrame(frame);
      seen.disconnect();
      watchSize.disconnect();
      document.removeEventListener("visibilitychange", run);
      controls.dispose();
      dispose(scene);
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [view, livery, tone]);

  if (failed) return <div className={`grid place-items-center bg-canvas p-6 text-center text-sm text-muted ${className ?? ""}`}>{tr("This device cannot show the 3D view. The flight details are still available.")}</div>;
  return <div ref={box} className={className} role="img" aria-label={view === "air" ? tr("3D drawing of the aircraft in flight") : tr("3D drawing of an airport")} />;
}
