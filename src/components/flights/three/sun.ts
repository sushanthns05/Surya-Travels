/** Height of the sun above the horizon in degrees, at a place and moment (good to about a degree). */
export function sunHeight(at: number, lat: number, lon: number): number {
  const r = Math.PI / 180;
  const d = at / 86_400_000 - 10_957.5; // days since noon on 1 January 2000
  const m = (357.529 + 0.98560028 * d) * r;
  const l = (280.459 + 0.98564736 * d + 1.915 * Math.sin(m) + 0.02 * Math.sin(2 * m)) * r;
  const tilt = 23.439 * r;
  const dec = Math.asin(Math.sin(tilt) * Math.sin(l));
  const ra = Math.atan2(Math.cos(tilt) * Math.sin(l), Math.cos(l));
  const hour = ((18.697374558 + 24.06570982441908 * d) * 15 + lon) * r - ra;
  return Math.asin(Math.sin(lat * r) * Math.sin(dec) + Math.cos(lat * r) * Math.cos(dec) * Math.cos(hour)) / r;
}
