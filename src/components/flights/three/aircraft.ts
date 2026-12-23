/** A general twin-engine airliner, drawn here from simple shapes: Surya's colours for Surya Airlines, plain for others. */
import * as THREE from "three";

/** Nose along +X, up along +Y, right wing along +Z. About 38 units long and 36 wide, close to metres. */
export interface AircraftModel {
  group: THREE.Group;
  gear: THREE.Group;
  /** Turns the engine fans and blinks the lights. */
  tick(seconds: number, enginesOn: boolean): void;
}
const NAVY = "#142b4a";
const GOLD = "#f5a81c";

function canvas(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
/** Everything painted on the body: a side view for each side, wrapped round the tube. */
const paint = (name: string | null) => canvas(2048, 1024, (g) => body(g, name));
/** Only the cabin windows, for their light at night. */
const lit = () => canvas(2048, 1024, (g) => {
  g.fillStyle = "#000000";
  g.fillRect(0, 0, 2048, 1024);
  g.fillStyle = "#ffd98a";
  for (const y of [256, 768]) for (let x = 264; x < 1784; x += 34) { g.beginPath(); g.roundRect(x, y === 256 ? y - 10 : y - 16, 15, 26, 7); g.fill(); }
});
function body(g: CanvasRenderingContext2D, name: string | null) {
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, 2048, 1024);
  // The texture goes once round the tube: the belly is at the top and bottom edges, the two sides at a quarter and three quarters.
  g.fillStyle = name ? NAVY : "#c9d1dc";
  g.fillRect(0, 0, 2048, 110);
  g.fillRect(0, 914, 2048, 110);
  g.fillStyle = name ? GOLD : "#9aa6b6";
  g.fillRect(0, 110, 2048, 16);
  g.fillRect(0, 898, 2048, 16);
  for (const [y, flip] of [[256, true], [768, false]] as const) {
    g.save();
    g.translate(1024, y);
    if (flip) g.scale(1, -1);
    g.fillStyle = "#22344d";
    for (let x = -760; x < 760; x += 34) { g.beginPath(); g.roundRect(x, -16, 15, 26, 7); g.fill(); }
    g.strokeStyle = "#a9b4c3";
    g.lineWidth = 3;
    for (const x of [-815, 790]) g.strokeRect(x, -44, 34, 82);
    if (name) {
      g.save();
      // On the right side the words run towards the nose, on the left side away from it.
      if (!flip) g.scale(-1, 1);
      g.fillStyle = NAVY;
      g.font = "700 92px Inter, Arial, sans-serif";
      g.textAlign = "center";
      g.fillText(name, flip ? 260 : -260, -52);
      g.restore();
    }
    g.restore();
  }
}
const sun = () => canvas(512, 512, (g) => {
  g.fillStyle = NAVY;
  g.fillRect(0, 0, 512, 512);
  g.translate(256, 250);
  g.fillStyle = GOLD;
  for (let i = 0; i < 16; i++) { g.save(); g.rotate((i * Math.PI) / 8); g.beginPath(); g.moveTo(-15, -112); g.lineTo(0, -172); g.lineTo(15, -112); g.fill(); g.restore(); }
  g.beginPath(); g.arc(0, 0, 92, 0, 7); g.fill();
  g.fillStyle = "#ffd36b";
  g.beginPath(); g.arc(0, 0, 66, 0, 7); g.fill();
});

/** A flat surface with thickness from its outline seen from above: [forward, sideways]. */
function surface(points: [number, number][], thick: number, mat: THREE.Material): THREE.Mesh {
  const s = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, z)));
  const geo = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: true, bevelThickness: thick * 0.5, bevelSize: 0.12, bevelSegments: 2 });
  geo.rotateX(Math.PI / 2);
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  return m;
}

export function buildAircraft(name: string | null, night = false): AircraftModel {
  const group = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: "#f3f5f8", roughness: 0.35, metalness: 0.25 });
  const accent = new THREE.MeshStandardMaterial({ color: name ? NAVY : "#8f9bac", roughness: 0.4, metalness: 0.25 });
  const metal = new THREE.MeshStandardMaterial({ color: "#aeb8c5", roughness: 0.3, metalness: 0.7 });
  const dark = new THREE.MeshStandardMaterial({ color: "#1a222e", roughness: 0.6 });
  const add = <T extends THREE.Object3D>(o: T, to: THREE.Object3D = group): T => { to.add(o); return o; };

  // Body: a tube that narrows at the nose and sweeps up at the tail.
  const profile: [number, number][] = [[-19, 0.25], [-17, 0.75], [-14, 1.35], [-10.5, 1.85], [-7, 2], [12.5, 2], [15, 1.86], [16.8, 1.5], [18, 0.98], [18.7, 0.45], [18.95, 0]];
  const shell = new THREE.LatheGeometry(profile.map(([y, r]) => new THREE.Vector2(r, y)), 48);
  const pos = shell.attributes.position as THREE.BufferAttribute;
  const uv = shell.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, (pos.getY(i) + 19) / 38, uv.getX(i));
  }
  shell.rotateZ(-Math.PI / 2);
  // Start of the turn is at the side; a quarter turn puts the seam under the belly.
  shell.rotateX(Math.PI / 2);
  for (let i = 0; i < pos.count; i++) if (pos.getX(i) < -7) pos.setY(i, pos.getY(i) + ((-7 - pos.getX(i)) / 12) ** 1.5 * 1.25);
  shell.computeVertexNormals();
  const tube = add(new THREE.Mesh(shell, new THREE.MeshStandardMaterial({ map: paint(name), roughness: 0.32, metalness: 0.15, ...(night ? { emissive: new THREE.Color("#ffffff"), emissiveMap: lit(), emissiveIntensity: 1.4 } : {}) })));
  tube.castShadow = true;
  // Cockpit windows
  const glass = new THREE.MeshStandardMaterial({ color: "#0d1826", roughness: 0.08, metalness: 0.6 });
  for (const a of [-0.62, -0.21, 0.21, 0.62]) {
    const w = add(new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.07, 0.62), glass));
    w.position.set(16.55, Math.cos(a) * 1.36, Math.sin(a) * 1.4);
    w.rotation.set(a, 0, -0.62);
  }

  const wing = surface([[4.4, 1.2], [-1.6, 16.6], [-3.2, 17.2], [-4, 17], [-3.4, 6.2], [-3.9, 1.2]], 0.34, white);
  const wingL = surface([[4.4, -1.2], [-1.6, -16.6], [-3.2, -17.2], [-4, -17], [-3.4, -6.2], [-3.9, -1.2]], 0.34, white);
  for (const [w, side] of [[wing, 1], [wingL, -1]] as const) {
    w.position.y = -0.75;
    w.rotation.x = -side * 0.085;
    add(w);
    const tip = add(new THREE.Mesh(new THREE.BoxGeometry(2, 2, 0.12), accent));
    tip.position.set(-3, 1.75, side * 17.1);
    tip.rotation.set(side * 0.14, 0, 0.45);
    const light = add(new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), new THREE.MeshBasicMaterial({ color: side > 0 ? "#22c55e" : "#ef4444" })));
    light.position.set(-1.5, 0.75, side * 16.9);
  }
  for (const side of [1, -1]) {
    const t = surface(([[-13.2, 0.6], [-16.4, 6], [-17.7, 6.2], [-17.1, 0.6]] as [number, number][]).map(([x, z]) => [x, z * side]), 0.2, white);
    t.position.y = 1.25;
    t.rotation.x = -side * 0.1;
    add(t);
  }
  const fin = new THREE.ExtrudeGeometry(new THREE.Shape([[-11.2, 1.7], [-16.2, 8.3], [-18.6, 8.3], [-17.6, 1.7]].map(([x, y]) => new THREE.Vector2(x, y))), { depth: 0.32, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08, bevelSegments: 2 });
  fin.translate(0, 0, -0.16);
  add(new THREE.Mesh(fin, accent)).castShadow = true;
  if (name) {
    const badge = new THREE.MeshStandardMaterial({ map: sun(), roughness: 0.4 });
    for (const side of [1, -1]) {
      const b = add(new THREE.Mesh(new THREE.CircleGeometry(1.45, 32), badge));
      b.position.set(-16.05, 5.1, side * 0.27);
      if (side < 0) b.rotation.y = Math.PI;
    }
  }

  const fans: THREE.Group[] = [];
  for (const side of [1, -1]) {
    const e = add(new THREE.Group());
    e.position.set(2.9, -2.15, side * 5.6);
    const cowl = add(new THREE.Mesh(new THREE.LatheGeometry([[0.72, -2.4], [1.02, -1.6], [1.22, -0.2], [1.2, 1.2], [1.06, 1.75], [0.95, 1.55], [0.95, 0.9]].map(([r, y]) => new THREE.Vector2(r, y)), 32), name ? new THREE.MeshStandardMaterial({ color: NAVY, roughness: 0.35, metalness: 0.3, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ color: "#e5e9ef", roughness: 0.35, metalness: 0.3, side: THREE.DoubleSide })), e);
    cowl.rotation.z = -Math.PI / 2;
    cowl.castShadow = true;
    const lip = add(new THREE.Mesh(new THREE.TorusGeometry(1.02, 0.1, 10, 32), name ? new THREE.MeshStandardMaterial({ color: GOLD, roughness: 0.35, metalness: 0.4 }) : metal), e);
    lip.position.x = 1.72;
    lip.rotation.y = Math.PI / 2;
    const fan = add(new THREE.Group(), e);
    fan.position.x = 1.1;
    const back = add(new THREE.Mesh(new THREE.CircleGeometry(0.96, 28), dark), fan);
    back.rotation.y = Math.PI / 2;
    back.position.x = -0.1;
    for (let i = 0; i < 14; i++) {
      const b = add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.86, 0.16), metal), fan);
      b.position.set(0, Math.cos((i * Math.PI) / 7) * 0.5, Math.sin((i * Math.PI) / 7) * 0.5);
      b.rotation.set((i * Math.PI) / 7, 0.5, 0);
    }
    const cone = add(new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.5, 16), metal), fan);
    cone.rotation.z = -Math.PI / 2;
    cone.position.x = 0.2;
    const pylon = add(new THREE.Mesh(new THREE.BoxGeometry(3, 1, 0.22), white), e);
    pylon.position.set(-1.2, 1.25, 0);
    const exhaust = add(new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.5, 20), metal), e);
    exhaust.rotation.z = Math.PI / 2;
    exhaust.position.x = -2.6;
    fans.push(fan);
  }

  const gear = add(new THREE.Group());
  for (const [x, z, r] of [[12.5, 0, 0.42], [-1.6, 2.6, 0.62], [-1.6, -2.6, 0.62]] as const) {
    const leg = add(new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 2.1), metal), gear);
    leg.position.set(x, -2.6, z);
    for (const s of [-0.32, 0.32]) {
      const w = add(new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.3, 20), dark), gear);
      w.rotation.x = Math.PI / 2;
      w.position.set(x, -4.35 + r, z + s);
    }
  }
  const beacon = add(new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), new THREE.MeshBasicMaterial({ color: "#ff3b30" })));
  beacon.position.set(0, 2.12, 0);
  return {
    group,
    gear,
    tick(t, on) {
      for (const f of fans) f.rotation.x = on ? t * 26 : 0;
      beacon.visible = on && t % 1.2 < 0.12;
    },
  };
}
/** How high the middle of the body stands above the ground on its wheels. */
export const STAND_HEIGHT = 4.35;

export function dispose(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) {
      (mat as THREE.MeshStandardMaterial).map?.dispose();
      (mat as THREE.MeshStandardMaterial).emissiveMap?.dispose();
      mat.dispose();
    }
  });
}
