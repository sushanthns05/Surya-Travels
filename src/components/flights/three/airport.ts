/** A made-up airport in general form: it copies no real terminal, and the page says so wherever it is shown. */
import * as THREE from "three";
import { buildAircraft, STAND_HEIGHT } from "./aircraft";

/** Where Surya's aircraft stands or drives, in the scene's metres. Its nose points along +X at heading 0. */
export const STAND = { x: -6, z: 8, turn: Math.PI / 2 } as const;
export const TAXI = { z: 66, from: -170, to: 170 } as const;

export function buildAirport(night = false): THREE.Group {
  const g = new THREE.Group();
  const mat = (color: string, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, ...o });
  const flat = (w: number, d: number, x: number, z: number, y: number, m: THREE.Material) => {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, d), m);
    p.rotation.x = -Math.PI / 2;
    p.position.set(x, y, z);
    p.receiveShadow = true;
    g.add(p);
    return p;
  };
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    b.position.set(x, y + h / 2, z);
    b.castShadow = b.receiveShadow = true;
    g.add(b);
    return b;
  };
  const [grass, apron, tar, white, yellow] = [mat("#7fa36b"), mat("#c3c9d1"), mat("#4b525c"), mat("#f8fafc"), mat("#f2c230")];
  const [wall, glass, roof, steel, navy, gold] = [mat("#eef1f5"), mat("#5f8fb8", { roughness: 0.12, metalness: 0.55, ...(night ? { emissive: "#ffcf7d", emissiveIntensity: 0.75 } : {}) }), mat("#dfe5ec", { roughness: 0.4, metalness: 0.3 }), mat("#8a96a6", { metalness: 0.4, roughness: 0.5 }), mat("#142b4a"), mat("#f5a81c")];

  flat(1400, 1400, 0, 0, -0.05, grass);
  flat(330, 92, 0, 32, 0, apron);
  flat(420, 16, 0, TAXI.z, 0.03, tar);
  flat(620, 34, 0, 128, 0.03, tar);
  for (const x of [-150, 150]) flat(16, 58, x, 98, 0.02, tar);
  // Runway: centre line, edges and threshold bars.
  for (let x = -290; x <= 290; x += 24) flat(13, 0.8, x, 128, 0.06, white);
  for (const z of [113, 143]) flat(600, 0.7, 0, z, 0.06, white);
  for (const end of [-296, 296]) for (let i = 0; i < 10; i++) flat(14, 1.4, end, 115.5 + i * 2.8, 0.06, white);
  flat(420, 0.45, 0, TAXI.z, 0.06, yellow);

  // Terminal: glass front towards the aircraft, under one long curved roof.
  box(250, 13, 26, 0, 0, -42, wall);
  box(244, 9.5, 1.2, 0, 1.6, -28.6, glass);
  for (let x = -120; x <= 120; x += 8) box(0.5, 11, 0.7, x, 1, -28, steel);
  const curve = new THREE.Shape();
  curve.moveTo(-20, 0);
  curve.quadraticCurveTo(0, 13, 24, 1.5);
  curve.lineTo(24, 0.5);
  curve.quadraticCurveTo(0, 11.5, -20, -1);
  const lid = new THREE.Mesh(new THREE.ExtrudeGeometry(curve, { depth: 262, bevelEnabled: false, curveSegments: 24 }), roof);
  lid.rotation.y = -Math.PI / 2;
  lid.position.set(131, 12.5, -44);
  lid.castShadow = true;
  g.add(lid);
  box(250, 0.8, 0.5, 0, 11.6, -27.8, gold);

  // Stands: a lead-in line, a bridge from the terminal, and other aircraft on some of them.
  for (const [i, x] of [-100, -53, STAND.x, 41, 88].entries()) {
    flat(0.45, 46, x, 27, 0.05, yellow);
    flat(11, 0.6, x, 3.5, 0.05, yellow);
    box(3.4, 3.2, 25, x - 7.6, 4.4, -16, wall);
    box(3.5, 1.3, 23, x - 7.6, 5.4, -16, glass);
    box(5.2, 3.6, 5, x - 6.4, 4.2, -3.2, steel);
    box(1.1, 4.4, 1.1, x - 7.6, 0, -8, steel);
    if (i === 0 || i === 3) {
      const p = buildAircraft(null, night);
      p.group.position.set(x, STAND_HEIGHT, 10);
      p.group.rotation.y = Math.PI / 2;
      g.add(p.group);
    }
    for (const [dx, m] of [[9, gold], [12.5, navy]] as const) {
      box(4.6, 1.5, 2, x + dx, 0.5, 2 + i, m);
      box(1.4, 1.1, 1.8, x + dx + 1.4, 2, 2 + i, glass);
    }
  }

  // Control tower
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 4, 38, 20), wall);
  tower.position.set(150, 19, -52);
  const cab = new THREE.Mesh(new THREE.CylinderGeometry(6.4, 4.6, 5.4, 12), glass);
  cab.position.set(150, 40.6, -52);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(5.4, 6.8, 1.3, 12), navy);
  cap.position.set(150, 44, -52);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 7), steel);
  mast.position.set(150, 48, -52);
  for (const m of [tower, cab, cap, mast]) { m.castShadow = true; g.add(m); }
  // Hangar
  box(46, 17, 38, -168, 0, -46, roof);
  box(38, 13, 0.6, -168, 0, -26.8, navy);

  const at: [number, number][] = [];
  // Fixed places, so that the picture is the same each time.
  for (let i = 0; i < 90; i++) at.push([((i * 73) % 620) - 310, i % 3 ? -86 - ((i * 37) % 90) : 172 + ((i * 41) % 80)]);
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.5, 0.7, 4), mat("#7a5a3c"), at.length);
  const crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(3.6, 1), mat("#4f8247"), at.length);
  const m4 = new THREE.Matrix4();
  at.forEach(([x, z], i) => {
    trunk.setMatrixAt(i, m4.makeTranslation(x, 2, z));
    const s = 0.8 + ((i * 7) % 5) / 9;
    crown.setMatrixAt(i, m4.makeScale(s, s * 1.15, s).setPosition(x, 6, z));
  });
  crown.castShadow = true;
  g.add(trunk, crown);
  return g;
}
