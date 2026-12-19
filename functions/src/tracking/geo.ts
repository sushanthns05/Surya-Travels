import type { GeoPoint, TrackingFreshness } from "./types";

/**
 * Public reference coordinates for major Indian railway stations and bus cities.
 * Used for map rendering and clearly-labelled estimated route positioning only.
 */
export const STATION_COORDS: Record<string, GeoPoint> = {
  // Karnataka
  SBC: { lat: 12.9784, lng: 77.5693 }, YPR: { lat: 13.0238, lng: 77.5504 }, SMVB: { lat: 13.0012, lng: 77.6516 },
  KJM: { lat: 13.0016, lng: 77.6746 }, BNC: { lat: 12.9936, lng: 77.5980 }, BAND: { lat: 13.0056, lng: 77.6285 },
  KGI: { lat: 12.9078, lng: 77.4765 }, MYA: { lat: 12.5269, lng: 76.8981 }, MYS: { lat: 12.3168, lng: 76.6458 },
  TK: { lat: 13.3409, lng: 77.1010 }, ASK: { lat: 13.3144, lng: 76.2564 }, HAS: { lat: 13.0068, lng: 76.1023 },
  SKLR: { lat: 12.9442, lng: 75.7866 }, MAQ: { lat: 12.8648, lng: 74.8427 }, MAJN: { lat: 12.8712, lng: 74.8768 },
  UD: { lat: 13.3292, lng: 74.7697 }, DVG: { lat: 14.4644, lng: 75.9218 }, UBL: { lat: 15.3510, lng: 75.1436 },
  DWR: { lat: 15.4589, lng: 75.0078 }, BGM: { lat: 15.8497, lng: 74.4977 }, KLBG: { lat: 17.3193, lng: 76.8343 },
  WADI: { lat: 17.0493, lng: 76.9937 }, BWT: { lat: 12.9912, lng: 78.1774 }, BAY: { lat: 15.1394, lng: 76.9214 },
  HPT: { lat: 15.2689, lng: 76.3909 }, SMET: { lat: 13.9299, lng: 75.5681 }, BJP: { lat: 16.8302, lng: 75.7100 },
  GDG: { lat: 15.4319, lng: 75.6350 }, BIDR: { lat: 17.9104, lng: 77.5199 }, RNR: { lat: 14.6184, lng: 75.6227 },
  CTA: { lat: 14.2251, lng: 76.3980 }, SL: { lat: 13.0085, lng: 74.7945 }, KUDA: { lat: 13.6316, lng: 74.6900 },
  KAWR: { lat: 14.8124, lng: 74.1297 },
  // Surya network: North Karnataka / Malnad (town-centre approximations)
  SRSI: { lat: 14.6195, lng: 74.8354 }, SDPR: { lat: 14.3436, lng: 74.8939 }, SAGR: { lat: 14.1667, lng: 75.0333 },
  YLP: { lat: 14.9618, lng: 74.7110 }, HVR: { lat: 14.7957, lng: 75.3991 }, KBL: { lat: 15.3510, lng: 76.1547 },
  GVT: { lat: 15.4319, lng: 76.5315 }, SNDR: { lat: 15.7690, lng: 76.7550 }, LSGR: { lat: 16.1572, lng: 76.5207 },
  RC: { lat: 16.2076, lng: 77.3463 }, YG: { lat: 16.7700, lng: 77.1376 }, SRPR: { lat: 16.5210, lng: 76.7578 },
  SDB: { lat: 17.1307, lng: 76.9437 }, HMBD: { lat: 17.7700, lng: 77.1300 }, BSKL: { lat: 17.8726, lng: 76.9497 },
  GKK: { lat: 16.1667, lng: 74.8333 }, MUDL: { lat: 16.3333, lng: 75.2833 }, JKD: { lat: 16.5046, lng: 75.2910 },
  BGK: { lat: 16.1691, lng: 75.6615 }, BDM: { lat: 15.9149, lng: 75.6768 }, ILKL: { lat: 15.9590, lng: 76.1136 },
  KSTG: { lat: 15.7562, lng: 76.1920 }, SNDG: { lat: 16.9196, lng: 76.2337 }, INDI: { lat: 17.1773, lng: 75.9526 },
  ATHN: { lat: 16.7275, lng: 75.0647 },
  // Tamil Nadu
  MAS: { lat: 13.0827, lng: 80.2750 }, MS: { lat: 13.0732, lng: 80.2609 }, TBM: { lat: 12.9249, lng: 80.1275 },
  KPD: { lat: 12.9718, lng: 79.1378 }, AJJ: { lat: 13.0846, lng: 79.6704 }, JTJ: { lat: 12.5675, lng: 78.5742 },
  SA: { lat: 11.6643, lng: 78.1460 }, ED: { lat: 11.3282, lng: 77.7267 }, TUP: { lat: 11.1085, lng: 77.3411 },
  CBE: { lat: 10.9968, lng: 76.9665 }, MDU: { lat: 9.9195, lng: 78.1193 }, TPJ: { lat: 10.7905, lng: 78.6857 },
  TEN: { lat: 8.7139, lng: 77.7567 }, CAPE: { lat: 8.0883, lng: 77.5385 }, VM: { lat: 11.9401, lng: 79.4861 },
  // Kerala
  TVC: { lat: 8.4875, lng: 76.9525 }, QLN: { lat: 8.8879, lng: 76.5947 }, ERS: { lat: 9.9699, lng: 76.2914 },
  ERN: { lat: 9.9912, lng: 76.2877 }, TCR: { lat: 10.5177, lng: 76.2087 }, SRR: { lat: 10.7574, lng: 76.2712 },
  PGT: { lat: 10.7867, lng: 76.6346 }, CLT: { lat: 11.2488, lng: 75.7804 }, CAN: { lat: 11.8745, lng: 75.3704 },
  KGQ: { lat: 12.4996, lng: 74.9869 },
  // Telangana & AP
  SC: { lat: 17.4344, lng: 78.5013 }, HYB: { lat: 17.3924, lng: 78.4682 }, KCG: { lat: 17.3910, lng: 78.4992 },
  KZJ: { lat: 17.9718, lng: 79.5060 }, WL: { lat: 17.9689, lng: 79.5941 }, BZA: { lat: 16.5186, lng: 80.6199 },
  VSKP: { lat: 17.7215, lng: 83.2899 }, RJY: { lat: 16.9891, lng: 81.7840 }, GNT: { lat: 16.3067, lng: 80.4365 },
  NLR: { lat: 14.4426, lng: 79.9865 }, TPTY: { lat: 13.6288, lng: 79.4192 }, RU: { lat: 13.6330, lng: 79.5144 },
  GTL: { lat: 15.1667, lng: 77.3833 },
  // Maharashtra & Goa
  CSMT: { lat: 18.9398, lng: 72.8355 }, LTT: { lat: 19.0697, lng: 72.8902 }, DR: { lat: 19.0178, lng: 72.8432 },
  MMCT: { lat: 18.9696, lng: 72.8194 }, BDTS: { lat: 19.0626, lng: 72.8410 }, TNA: { lat: 19.1860, lng: 72.9759 },
  PNVL: { lat: 18.9894, lng: 73.1219 }, KYN: { lat: 19.2355, lng: 73.1305 }, PUNE: { lat: 18.5289, lng: 73.8744 },
  SUR: { lat: 17.6599, lng: 75.9064 }, NGP: { lat: 21.1520, lng: 79.0882 }, NK: { lat: 19.9479, lng: 73.8427 },
  RN: { lat: 16.9902, lng: 73.3120 }, MAO: { lat: 15.2712, lng: 73.9688 }, KOP: { lat: 16.7050, lng: 74.2433 },
  // North, West, East
  NDLS: { lat: 28.6429, lng: 77.2191 }, NZM: { lat: 28.5885, lng: 77.2512 }, DLI: { lat: 28.6619, lng: 77.2274 },
  AGC: { lat: 27.1575, lng: 77.9912 }, JP: { lat: 26.9196, lng: 75.7878 }, CDG: { lat: 30.7016, lng: 76.8213 },
  ADI: { lat: 23.0273, lng: 72.6008 }, BRC: { lat: 22.3106, lng: 73.1812 }, ST: { lat: 21.2049, lng: 72.8411 },
  LKO: { lat: 26.8318, lng: 80.9191 }, CNB: { lat: 26.4539, lng: 80.3510 }, PRYJ: { lat: 25.4448, lng: 81.8295 },
  BSB: { lat: 25.3272, lng: 82.9866 }, HWH: { lat: 22.5839, lng: 88.3426 }, SDAH: { lat: 22.5675, lng: 88.3700 },
  PNBE: { lat: 25.6022, lng: 85.1376 }, BPL: { lat: 23.2673, lng: 77.4126 }, JHS: { lat: 25.4368, lng: 78.5567 },
  GWL: { lat: 26.2183, lng: 78.1828 },
};

export const CITY_COORDS: Record<string, GeoPoint> = {
  bengaluru: { lat: 12.9716, lng: 77.5946 },
  mysuru: { lat: 12.2958, lng: 76.6394 },
  mangaluru: { lat: 12.9141, lng: 74.8560 },
  hubballi: { lat: 15.3647, lng: 75.1240 },
  belagavi: { lat: 15.8497, lng: 74.4977 },
  davangere: { lat: 14.4644, lng: 75.9218 },
  udupi: { lat: 13.3409, lng: 74.7421 },
  madikeri: { lat: 12.4244, lng: 75.7382 },
  chennai: { lat: 13.0827, lng: 80.2707 },
  coimbatore: { lat: 11.0168, lng: 76.9558 },
  madurai: { lat: 9.9252, lng: 78.1198 },
  salem: { lat: 11.6643, lng: 78.1460 },
  ooty: { lat: 11.4102, lng: 76.6950 },
  hyderabad: { lat: 17.3850, lng: 78.4867 },
  vijayawada: { lat: 16.5062, lng: 80.6480 },
  tirupati: { lat: 13.6288, lng: 79.4192 },
  visakhapatnam: { lat: 17.6868, lng: 83.2185 },
  kochi: { lat: 9.9312, lng: 76.2673 },
  thiruvananthapuram: { lat: 8.5241, lng: 76.9366 },
  mumbai: { lat: 19.0760, lng: 72.8777 },
  pune: { lat: 18.5204, lng: 73.8567 },
  nashik: { lat: 19.9975, lng: 73.7898 },
  panaji: { lat: 15.4909, lng: 73.8278 },
  delhi: { lat: 28.6139, lng: 77.2090 },
  jaipur: { lat: 26.9124, lng: 75.7873 },
  agra: { lat: 27.1767, lng: 78.0081 },
  chandigarh: { lat: 30.7333, lng: 76.7794 },
  manali: { lat: 32.2432, lng: 77.1892 },
};

export function getStationCoords(code: string): GeoPoint | null {
  return STATION_COORDS[code.toUpperCase()] ?? null;
}

export function getCityCoords(cityId: string): GeoPoint | null {
  return CITY_COORDS[cityId.toLowerCase()] ?? null;
}

/** Great-circle distance in km (used only as fallback when route distance is unavailable). */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * sinLng * sinLng;
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function interpolatePoint(a: GeoPoint, b: GeoPoint, fraction: number): GeoPoint {
  const t = Math.min(1, Math.max(0, fraction));
  return {
    lat: Number((a.lat + (b.lat - a.lat) * t).toFixed(6)),
    lng: Number((a.lng + (b.lng - a.lng) * t).toFixed(6)),
  };
}

/** Configurable GPS freshness thresholds (seconds). */
export const FRESHNESS_FRESH_SEC = Number(process.env.GPS_FRESH_SECONDS) || 30;
export const FRESHNESS_DELAYED_SEC = Number(process.env.GPS_DELAYED_SECONDS) || 120;

export function classifyFreshness(lastUpdatedAt: number | null, now: number, status?: string): TrackingFreshness {
  if (!lastUpdatedAt || status === "COMPLETED" || status === "OFFLINE") return "OFFLINE";
  const ageSec = Math.max(0, (now - lastUpdatedAt) / 1000);
  if (ageSec <= FRESHNESS_FRESH_SEC) return "FRESH";
  if (ageSec <= FRESHNESS_DELAYED_SEC) return "DELAYED";
  return "STALE";
}

