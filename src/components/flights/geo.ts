/** Points along the shortest path, so that long lines curve as they do on a globe. */
export function greatCircle([lon1, lat1]: [number, number], [lon2, lat2]: [number, number], steps = 64): [number, number][] {
  const r = Math.PI / 180;
  const v = (lon: number, lat: number) => [Math.cos(lat * r) * Math.cos(lon * r), Math.cos(lat * r) * Math.sin(lon * r), Math.sin(lat * r)] as const;
  const [a, b] = [v(lon1, lat1), v(lon2, lat2)];
  const w = Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
  if (w < 1e-6) return [[lon1, lat1], [lon2, lat2]];
  return unwrap(Array.from({ length: steps + 1 }, (_, i) => {
    const [p, q] = [Math.sin((1 - i / steps) * w) / Math.sin(w), Math.sin((i / steps) * w) / Math.sin(w)];
    const [x, y, z] = [0, 1, 2].map((n) => p * a[n]! + q * b[n]!) as [number, number, number];
    return [Math.atan2(y, x) / r, Math.atan2(z, Math.hypot(x, y)) / r] as [number, number];
  }));
}
/** Keeps a line whole where it crosses the 180° meridian. */
export function unwrap(line: [number, number][]): [number, number][] {
  let shift = 0;
  return line.map(([lon, lat], i) => {
    if (i) {
      const d = lon - line[i - 1]![0];
      if (d > 180) shift -= 360;
      else if (d < -180) shift += 360;
    }
    return [lon + shift, lat];
  });
}
