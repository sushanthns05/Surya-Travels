import type { GeoPoint, TrackingFreshness } from "./types";
import { getStation, haltLineSpanKm, pointOnSection } from "../shared";

/**
 * Public reference coordinates for major Indian railway stations and bus cities.
 * Used for map rendering and clearly-labelled estimated route positioning only.
 */
export const STATION_COORDS: Record<string, GeoPoint> = {
  // Karnataka
  SBC: { lat: 12.9784, lng: 77.5693 }, YPR: { lat: 13.0238, lng: 77.5504 }, SMVB: { lat: 13.0012, lng: 77.6516 },
  KJM: { lat: 13.0016, lng: 77.6746 }, BNC: { lat: 12.9936, lng: 77.5980 }, BAND: { lat: 13.0056, lng: 77.6285 },
  KGI: { lat: 12.9078, lng: 77.4765 }, KRNR: { lat: 12.4425, lng: 76.3826 }, RMGM: { lat: 12.7209, lng: 77.2799 }, CPT: { lat: 12.6544, lng: 77.2071 }, HLN: { lat: 12.7862, lng: 76.2431 }, MYA: { lat: 12.5269, lng: 76.8981 }, MYS: { lat: 12.3168, lng: 76.6458 },
  TK: { lat: 13.3409, lng: 77.1010 }, ASK: { lat: 13.3144, lng: 76.2564 }, HAS: { lat: 13.0068, lng: 76.1023 },
  SKLR: { lat: 12.9454, lng: 75.7791 },
  // Halts on the Mangaluru line down the Shiradi ghat, on its drawn track (Shiradi Ghat Halt at Surya's Shiradi Ghat point).
  SRGH: { lat: 12.8467, lng: 75.695 }, GNDY: { lat: 12.82832, lng: 75.58013 }, UPNG: { lat: 12.86111, lng: 75.21387 }, MAQ: { lat: 12.8648, lng: 74.8427 }, MAJN: { lat: 12.8712, lng: 74.8768 },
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
  // Stations added from the Surya stations report
  AD: { lat: 15.627, lng: 77.275 }, AKP: { lat: 17.691, lng: 83.004 }, BPP: { lat: 15.904, lng: 80.467 },
  BVRM: { lat: 16.544, lng: 81.521 }, BVRT: { lat: 16.54, lng: 81.529 }, BZM: { lat: 17.89, lng: 83.45 },
  CLX: { lat: 15.824, lng: 80.352 }, DHNE: { lat: 15.395, lng: 77.873 }, DVD: { lat: 17.7, lng: 83.15 },
  GY: { lat: 15.118, lng: 77.634 }, GDV: { lat: 16.435, lng: 80.995 }, GDR: { lat: 14.146, lng: 79.851 },
  COA: { lat: 16.99, lng: 82.28 }, CCT: { lat: 16.96, lng: 82.238 }, KOU: { lat: 14.913, lng: 79.993 },
  KVR: { lat: 17.016, lng: 81.731 }, KCC: { lat: 16.48, lng: 80.59 }, KGL: { lat: 12.749, lng: 78.343 },
  MALM: { lat: 15.9, lng: 77.42 }, MRK: { lat: 15.735, lng: 79.27 }, NS: { lat: 16.434, lng: 81.697 },
  NRT: { lat: 16.236, lng: 80.049 }, NDD: { lat: 16.905, lng: 81.672 }, PAK: { lat: 13.454, lng: 79.114 },
  PKO: { lat: 16.517, lng: 81.729 }, PSA: { lat: 18.773, lng: 84.41 }, PKD: { lat: 14.083, lng: 77.596 },
  SSP: { lat: 14.165, lng: 77.811 }, CHE: { lat: 18.297, lng: 83.897 }, TDD: { lat: 16.814, lng: 81.527 },
  TAD: { lat: 14.908, lng: 78.01 }, TNKU: { lat: 16.757, lng: 81.681 }, TUNI: { lat: 17.359, lng: 82.546 },
  HSU: { lat: 13.829, lng: 77.491 }, BPB: { lat: 24.868, lng: 92.596 }, BPRD: { lat: 26.503, lng: 90.969 },
  CPK: { lat: 26.208, lng: 92.52 }, DPU: { lat: 25.843, lng: 93.431 }, GLPT: { lat: 26.176, lng: 90.626 },
  HJI: { lat: 26.003, lng: 92.856 }, JTTN: { lat: 26.757, lng: 94.204 }, KXJ: { lat: 24.869, lng: 92.354 },
  KOJ: { lat: 26.401, lng: 90.272 }, MXN: { lat: 26.657, lng: 94.316 }, MZS: { lat: 27.79, lng: 95.33 },
  NTSK: { lat: 27.48, lng: 95.35 }, NLP: { lat: 27.236, lng: 94.106 }, RNY: { lat: 26.448, lng: 91.618 },
  SLGR: { lat: 26.88, lng: 94.77 }, TSK: { lat: 27.49, lng: 95.36 }, BHRI: { lat: 24.19, lng: 92.54 },
  JRBM: { lat: 24.805, lng: 93.118 }, MEND: { lat: 25.927, lng: 90.64 }, RNPR: { lat: 27.177, lng: 88.53 },
  DMR: { lat: 24.373, lng: 92.167 }, SBRM: { lat: 23.002, lng: 91.722 }, UDPU: { lat: 23.533, lng: 91.482 },
  AUBR: { lat: 24.82, lng: 84.35 }, BKP: { lat: 25.461, lng: 85.531 }, BMKI: { lat: 26.649, lng: 84.917 },
  BGS: { lat: 25.418, lng: 86.129 }, BTH: { lat: 26.802, lng: 84.503 }, BEHS: { lat: 25.197, lng: 85.522 },
  BXR: { lat: 25.564, lng: 83.978 }, DOS: { lat: 24.904, lng: 84.182 }, HJP: { lat: 25.693, lng: 85.219 },
  JMU: { lat: 24.92, lng: 86.224 }, JYG: { lat: 26.592, lng: 86.137 }, KIR: { lat: 25.539, lng: 87.571 },
  KGG2: { lat: 25.502, lng: 86.479 }, KNE: { lat: 26.105, lng: 87.95 }, KIUL: { lat: 25.17, lng: 86.1 },
  MBI: { lat: 26.354, lng: 86.072 }, MKA: { lat: 25.395, lng: 85.92 }, NNA: { lat: 25.39, lng: 87.098 },
  PPTA: { lat: 25.629, lng: 85.078 }, PRNA: { lat: 25.778, lng: 87.475 }, RGD: { lat: 25.026, lng: 85.42 },
  RXL: { lat: 26.981, lng: 84.851 }, SHC: { lat: 25.88, lng: 86.6 }, SSM: { lat: 24.949, lng: 84.031 },
  SMI: { lat: 26.593, lng: 85.491 }, SV: { lat: 26.221, lng: 84.356 }, SEE: { lat: 25.7, lng: 85.18 },
  ABKP: { lat: 23.119, lng: 83.196 }, BHT: { lat: 21.735, lng: 81.947 }, BPHB: { lat: 21.205, lng: 81.38 },
  CPH: { lat: 22.039, lng: 82.649 }, DGG: { lat: 21.189, lng: 80.756 }, JDL: { lat: 19.082, lng: 82.022 },
  KRBA: { lat: 22.357, lng: 82.682 }, MHD: { lat: 21.107, lng: 82.095 }, PND: { lat: 22.775, lng: 81.958 },
  RJN: { lat: 21.097, lng: 81.029 }, USL: { lat: 22.103, lng: 82.13 }, AML: { lat: 21.603, lng: 71.222 },
  AKV: { lat: 21.626, lng: 73.015 }, BLDI: { lat: 24.19, lng: 72.04 }, BTD: { lat: 22.17, lng: 71.667 },
  DHD: { lat: 22.835, lng: 74.255 }, GDA: { lat: 22.777, lng: 73.62 }, JND: { lat: 21.522, lng: 70.457 },
  KHD: { lat: 24.03, lng: 73.04 }, MSH: { lat: 23.588, lng: 72.369 }, MVI: { lat: 22.817, lng: 70.837 },
  ND: { lat: 22.693, lng: 72.861 }, NVS: { lat: 20.946, lng: 72.952 }, OKHA: { lat: 22.467, lng: 69.07 },
  PTN: { lat: 23.85, lng: 72.126 }, PBR: { lat: 21.642, lng: 69.609 }, PRTN: { lat: 22.29, lng: 73.207 },
  SIOB: { lat: 23.304, lng: 70.507 }, SOJN: { lat: 21.712, lng: 71.966 }, SUNR: { lat: 22.727, lng: 71.649 },
  WKR: { lat: 22.611, lng: 70.933 }, UMB2: { lat: 30.36, lng: 76.8 }, GZB2: { lat: 28.692, lng: 76.935 },
  BNW: { lat: 28.793, lng: 76.139 }, JHL: { lat: 29.792, lng: 75.825 }, JIND: { lat: 29.316, lng: 76.314 },
  KRL: { lat: 29.686, lng: 76.99 }, BWN2: { lat: 28.144, lng: 77.326 }, SSA: { lat: 29.534, lng: 75.029 },
  SNP: { lat: 28.994, lng: 77.019 }, BEAS: { lat: 31.516, lng: 75.29 }, FZR: { lat: 30.925, lng: 74.613 },
  MSZ: { lat: 29.988, lng: 75.401 }, MOGA: { lat: 30.817, lng: 75.172 }, NLDM: { lat: 31.389, lng: 76.375 },
  BPL2: { lat: 32.255, lng: 75.65 }, PGW: { lat: 31.224, lng: 75.77 }, RPJ: { lat: 30.484, lng: 76.594 },
  SAG: { lat: 30.245, lng: 75.842 }, SIR: { lat: 30.643, lng: 76.385 }, BAHL: { lat: 33.433, lng: 75.2 },
  BAR: { lat: 34.198, lng: 74.364 }, JAT2: { lat: 32.37, lng: 75.52 }, QAZ: { lat: 33.59, lng: 75.165 },
  KPV: { lat: 29.214, lng: 78.957 }, KOTD: { lat: 29.746, lng: 78.522 }, LDY: { lat: 29.06, lng: 79.52 },
  RMX: { lat: 28.98, lng: 79.4 }, RMR: { lat: 29.395, lng: 79.126 }, BRWD: { lat: 23.85, lng: 84.12 },
  CBSA: { lat: 22.55, lng: 85.8 }, CKP: { lat: 22.676, lng: 85.629 }, DTO: { lat: 24.035, lng: 84.067 },
  DGHR: { lat: 24.483, lng: 86.7 }, DUMK: { lat: 24.268, lng: 87.249 }, GHD: { lat: 24.15, lng: 83.8 },
  GTS: { lat: 22.585, lng: 86.479 }, GRD: { lat: 24.191, lng: 86.3 }, KQR: { lat: 24.467, lng: 85.6 },
  MURI: { lat: 23.37, lng: 85.86 }, GMO: { lat: 23.874, lng: 86.152 }, PKR: { lat: 24.633, lng: 87.849 },
  PNME: { lat: 23.96, lng: 86.14 }, SBG: { lat: 25.24, lng: 87.64 }, LK: { lat: 15.427, lng: 74.741 },
  BYPL: { lat: 12.991, lng: 77.652 }, BGMU: { lat: 12.925, lng: 77.546 }, BLR: { lat: 12.995, lng: 78.185 },
  BANT: { lat: 12.89, lng: 75.035 }, BGMN: { lat: 15.86, lng: 74.52 }, DRU: { lat: 13.848, lng: 75.705 },
  BHAL: { lat: 18.044, lng: 77.206 }, BIR: { lat: 13.597, lng: 75.971 }, CMNR: { lat: 11.926, lng: 76.94 },
  CBP: { lat: 13.435, lng: 77.727 }, CMGR: { lat: 13.316, lng: 75.772 }, DBU: { lat: 13.292, lng: 77.537 },
  KIG: { lat: 13.553, lng: 76.012 }, KRN: { lat: 13.214, lng: 74.992 }, KOZ: { lat: 13.137, lng: 78.13 },
  KGG: { lat: 12.44, lng: 76.38 }, KBG: { lat: 16.63, lng: 74.85 }, LWR: { lat: 15.465, lng: 74.513 },
  NTW: { lat: 12.12, lng: 76.68 }, PUT: { lat: 12.76, lng: 75.2 }, RBG: { lat: 16.49, lng: 74.78 },
  SRF: { lat: 14.17, lng: 75.02 }, SPT: { lat: 13.43, lng: 76.69 }, SDT: { lat: 17.18, lng: 77.29 },
  DMM2: { lat: 13.34, lng: 78.21 }, SBHR: { lat: 12.7315, lng: 75.5579 }, KNGL: { lat: 13.0236, lng: 77.0297 }, CNPT: { lat: 12.9046, lng: 76.3886 }, TLGP: { lat: 14.214, lng: 74.88 },
  TK2: { lat: 13.257, lng: 76.478 }, TNGL: { lat: 15.19, lng: 76.66 }, WFD: { lat: 12.996, lng: 77.761 },
  YLM: { lat: 13.1, lng: 77.596 }, AFK: { lat: 10.19, lng: 76.386 }, CKI: { lat: 10.3, lng: 76.336 },
  CGY: { lat: 9.444, lng: 76.54 }, CNGR: { lat: 9.318, lng: 76.611 }, GUV: { lat: 10.594, lng: 76.041 },
  IJK: { lat: 10.343, lng: 76.212 }, KZE: { lat: 12.318, lng: 75.09 }, KPY: { lat: 9.054, lng: 76.535 },
  KCVL: { lat: 8.5, lng: 76.9 }, KMQ: { lat: 9.9, lng: 76.31 }, KTU: { lat: 10.836, lng: 76.03 },
  MVLK: { lat: 9.25, lng: 76.55 }, NTA: { lat: 8.4, lng: 77.085 }, NIL: { lat: 11.276, lng: 76.226 },
  NLE: { lat: 12.258, lng: 75.135 }, OTP: { lat: 10.773, lng: 76.377 }, PGI: { lat: 11.05, lng: 75.86 },
  PVK: { lat: 8.808, lng: 76.668 }, PTB: { lat: 10.806, lng: 76.195 }, PAY: { lat: 12.103, lng: 75.205 },
  PUU: { lat: 9.017, lng: 76.926 }, QLD: { lat: 11.437, lng: 75.695 }, STKT: { lat: 9.04, lng: 76.63 },
  TLY: { lat: 11.749, lng: 75.493 }, TRVL: { lat: 9.385, lng: 76.575 }, BDJ: { lat: 11.61, lng: 75.59 },
  WKI: { lat: 10.66, lng: 76.25 }, APR: { lat: 23.103, lng: 81.69 }, BZU: { lat: 21.902, lng: 77.898 },
  CWA: { lat: 22.057, lng: 78.939 }, DMO: { lat: 23.832, lng: 79.442 }, DWX: { lat: 22.966, lng: 76.051 },
  DADN: { lat: 22.552, lng: 75.762 }, GUNA: { lat: 24.647, lng: 77.312 }, KURJ: { lat: 24.885, lng: 79.92 },
  KMZ: { lat: 23.834, lng: 80.394 }, MYR: { lat: 24.262, lng: 80.761 }, MDS: { lat: 24.076, lng: 75.069 },
  MKP: { lat: 25.06, lng: 81.1 }, MRA: { lat: 26.497, lng: 77.991 }, NAD: { lat: 23.458, lng: 75.417 },
  NDPM: { lat: 22.752, lng: 77.718 }, NU: { lat: 22.947, lng: 79.194 }, NMH: { lat: 24.471, lng: 74.871 },
  PPI: { lat: 22.757, lng: 78.355 }, BHS: { lat: 23.481, lng: 77.74 }, SHRN: { lat: 23.2, lng: 77.085 },
  SDL: { lat: 23.296, lng: 81.356 }, SVPI: { lat: 25.423, lng: 77.66 }, SGRL: { lat: 24.199, lng: 82.675 },
  VGL: { lat: 23.525, lng: 77.809 }, ADVI: { lat: 20.94, lng: 77.57 }, AMI: { lat: 20.932, lng: 77.752 },
  ADH: { lat: 19.119, lng: 72.847 }, BPQ2: { lat: 19.85, lng: 79.35 }, BSHI: { lat: 18.234, lng: 75.692 },
  BAP: { lat: 19.62, lng: 74.65 }, BRD: { lat: 21.19, lng: 79.59 }, BHI: { lat: 19.296, lng: 73.063 },
  CSN: { lat: 20.462, lng: 75.01 }, CCH: { lat: 18.628, lng: 73.799 }, CCG: { lat: 18.935, lng: 72.827 },
  DRD: { lat: 19.991, lng: 72.743 }, DMN: { lat: 20.785, lng: 78.13 }, DDI: { lat: 21.324, lng: 74.565 },
  GHV: { lat: 19.086, lng: 72.908 }, G: { lat: 21.461, lng: 80.192 }, HDP: { lat: 18.5, lng: 73.94 },
  HNL: { lat: 19.716, lng: 77.149 }, IGP: { lat: 19.696, lng: 73.561 }, J: { lat: 19.841, lng: 75.886 },
  KRD: { lat: 17.289, lng: 74.182 }, KJT: { lat: 18.911, lng: 73.325 }, KPG: { lat: 19.88, lng: 74.477 },
  KWV: { lat: 18.093, lng: 75.416 }, KRLA: { lat: 19.065, lng: 72.879 }, LS: { lat: 20.15, lng: 74.233 },
  MKU: { lat: 20.885, lng: 76.2 }, NDB: { lat: 21.37, lng: 74.24 }, PLG: { lat: 19.697, lng: 72.765 },
  PAU: { lat: 19.18, lng: 77.03 }, SLI: { lat: 16.852, lng: 74.581 }, STR: { lat: 17.68, lng: 74.018 },
  SEGM: { lat: 20.735, lng: 78.66 }, SEG: { lat: 20.793, lng: 76.699 }, TMR: { lat: 21.38, lng: 79.74 },
  BSR: { lat: 19.383, lng: 72.832 }, ANGL: { lat: 20.84, lng: 85.1 }, BLGR: { lat: 20.709, lng: 83.484 },
  BALU: { lat: 19.736, lng: 85.212 }, BRGA: { lat: 21.333, lng: 83.62 }, BARI: { lat: 21.934, lng: 86.733 },
  BHC: { lat: 21.058, lng: 86.496 }, CAP: { lat: 19.355, lng: 84.985 }, DNKL: { lat: 20.659, lng: 85.598 },
  JJKR: { lat: 20.95, lng: 86.12 }, KDP2: { lat: 21.628, lng: 85.582 }, KRPU: { lat: 18.811, lng: 82.711 },
  PDRD: { lat: 20.316, lng: 86.61 }, RGDA: { lat: 19.171, lng: 83.416 }, SBPY: { lat: 21.47, lng: 83.97 },
  TLHD: { lat: 20.95, lng: 85.23 }, TIG: { lat: 20.289, lng: 83.15 }, BKI: { lat: 27.055, lng: 76.573 },
  BER: { lat: 26.101, lng: 74.32 }, BGKT: { lat: 26.25, lng: 73.03 }, CNA: { lat: 24.91, lng: 74.66 },
  CUR: { lat: 28.304, lng: 74.967 }, DO: { lat: 26.888, lng: 76.338 }, FA: { lat: 25.235, lng: 73.24 },
  GGC: { lat: 26.474, lng: 76.717 }, HMH: { lat: 29.582, lng: 74.329 }, KSG: { lat: 26.59, lng: 74.854 },
  LUNI: { lat: 26.0, lng: 73.0 }, MJ: { lat: 25.726, lng: 73.608 }, MVJ: { lat: 24.795, lng: 73.995 },
  MTD: { lat: 26.7, lng: 74.04 }, NGO: { lat: 27.202, lng: 73.731 }, PMY: { lat: 25.771, lng: 73.323 },
  FL: { lat: 26.874, lng: 75.244 }, RMA: { lat: 24.646, lng: 75.944 }, SDLP: { lat: 28.64, lng: 75.38 },
  SGNR: { lat: 29.904, lng: 73.877 }, SIKR: { lat: 27.61, lng: 75.14 }, SOG: { lat: 29.317, lng: 73.9 },
  AVD: { lat: 13.115, lng: 80.098 }, MSB: { lat: 13.092, lng: 80.292 }, CDM: { lat: 11.399, lng: 79.693 },
  CUPJ: { lat: 11.7, lng: 79.76 }, DPJ: { lat: 12.128, lng: 78.158 }, GYM: { lat: 13.009, lng: 80.213 },
  GPD: { lat: 13.407, lng: 80.108 }, KGI2: { lat: 12.834, lng: 79.703 }, CJ: { lat: 12.84, lng: 79.72 },
  KKDI: { lat: 10.074, lng: 78.78 }, CVP: { lat: 9.171, lng: 77.869 }, KJM2: { lat: 12.519, lng: 78.214 },
  MTT: { lat: 13.037, lng: 80.222 }, MNM: { lat: 9.69, lng: 78.46 }, MV: { lat: 11.103, lng: 79.655 },
  MAP: { lat: 12.115, lng: 78.44 }, NGL: { lat: 10.766, lng: 79.843 }, NMKL: { lat: 11.219, lng: 78.168 },
  PLNI: { lat: 10.45, lng: 77.52 }, PTJ: { lat: 10.96, lng: 76.97 }, POY: { lat: 10.659, lng: 77.008 },
  PDKT: { lat: 10.381, lng: 78.821 }, PGR: { lat: 11.07, lng: 77.99 }, SXT: { lat: 9.17, lng: 77.54 },
  SRT: { lat: 9.357, lng: 77.914 }, SCT: { lat: 8.975, lng: 77.25 }, SVKS: { lat: 9.453, lng: 77.798 },
  TSI: { lat: 8.959, lng: 77.315 }, TRL: { lat: 13.143, lng: 79.909 }, TVM: { lat: 12.231, lng: 79.067 },
  TVR: { lat: 10.772, lng: 79.637 }, TNPM: { lat: 13.125, lng: 80.29 }, VLNK: { lat: 10.683, lng: 79.844 },
  VLR: { lat: 12.92, lng: 79.135 }, VPT: { lat: 9.58, lng: 77.957 }, VRI: { lat: 11.519, lng: 79.326 },
  ADB: { lat: 19.664, lng: 78.532 }, BSX: { lat: 18.88, lng: 77.95 }, BMT: { lat: 17.444, lng: 78.463 },
  BG: { lat: 17.511, lng: 78.889 }, DKJ: { lat: 17.444, lng: 80.15 }, FM: { lat: 17.33, lng: 78.475 },
  GWD: { lat: 16.235, lng: 77.8 }, JCL: { lat: 16.763, lng: 78.141 }, ZN: { lat: 17.724, lng: 79.152 },
  KMC: { lat: 18.32, lng: 78.337 }, MDR: { lat: 16.917, lng: 80.37 }, MABD: { lat: 17.598, lng: 80.002 },
  MCI: { lat: 18.871, lng: 79.444 }, MED: { lat: 17.63, lng: 78.481 }, MRGA: { lat: 16.872, lng: 79.563 },
  MLY: { lat: 17.462, lng: 78.56 }, NLDA: { lat: 17.057, lng: 79.267 }, PDPL: { lat: 18.614, lng: 79.374 },
  RDM: { lat: 18.8, lng: 79.45 }, SKZR: { lat: 19.33, lng: 79.47 }, TDU: { lat: 17.247, lng: 77.577 },
  VKB: { lat: 17.336, lng: 77.904 }, ZHB: { lat: 17.681, lng: 77.607 }, AMH: { lat: 26.068, lng: 83.184 },
  BNZ: { lat: 26.88, lng: 80.96 }, BRK: { lat: 27.575, lng: 81.594 }, BNDA: { lat: 25.476, lng: 80.335 },
  BZM2: { lat: 26.926, lng: 81.199 }, BST: { lat: 26.801, lng: 82.732 }, BJO: { lat: 29.372, lng: 78.136 },
  CH: { lat: 28.45, lng: 78.783 }, CKTD: { lat: 25.2, lng: 80.9 }, CAR: { lat: 25.126, lng: 82.88 },
  DEOS: { lat: 26.502, lng: 83.779 }, FBD: { lat: 27.39, lng: 79.58 }, FZD: { lat: 27.15, lng: 78.395 },
  GTNR: { lat: 26.851, lng: 81.008 }, HPU: { lat: 28.73, lng: 77.776 }, HR: { lat: 27.395, lng: 80.131 },
  JOP: { lat: 25.746, lng: 82.684 }, JNU: { lat: 25.733, lng: 82.7 }, KJN: { lat: 27.055, lng: 79.919 },
  CPJ: { lat: 26.93, lng: 83.72 }, KLD: { lat: 26.773, lng: 83.072 }, LMP: { lat: 27.948, lng: 80.779 },
  LAR: { lat: 24.69, lng: 78.418 }, MBDP: { lat: 25.897, lng: 81.945 }, MAU: { lat: 25.942, lng: 83.561 },
  MZP: { lat: 25.146, lng: 82.569 }, MOZ: { lat: 28.835, lng: 77.578 }, MZN: { lat: 29.473, lng: 77.703 },
  NBD: { lat: 29.613, lng: 78.342 }, ORAI: { lat: 25.99, lng: 79.45 }, PBE: { lat: 28.632, lng: 79.804 },
  RBL: { lat: 26.23, lng: 81.233 }, RMU: { lat: 28.81, lng: 79.025 }, SPN: { lat: 27.883, lng: 79.912 },
  STP: { lat: 27.568, lng: 80.683 }, SNK: { lat: 24.519, lng: 83.02 }, SLN: { lat: 26.264, lng: 82.072 },
  TDL: { lat: 27.208, lng: 78.234 }, ON: { lat: 26.539, lng: 80.488 }, ADRA: { lat: 23.497, lng: 86.672 },
  APDJ: { lat: 26.484, lng: 89.522 }, AND: { lat: 23.593, lng: 87.2 }, AZ: { lat: 24.24, lng: 88.27 },
  BDC: { lat: 22.92, lng: 88.38 }, BQA: { lat: 23.232, lng: 87.074 }, BHB: { lat: 24.1, lng: 88.25 },
  BHP: { lat: 23.67, lng: 87.7 }, DJ: { lat: 27.041, lng: 88.266 }, DGHA: { lat: 21.627, lng: 87.509 },
  HLZ: { lat: 22.025, lng: 88.059 }, JPE: { lat: 26.52, lng: 88.72 }, KYN2: { lat: 22.975, lng: 88.434 },
  KNJ: { lat: 23.405, lng: 88.49 }, KGN: { lat: 26.881, lng: 88.278 }, MDN: { lat: 22.424, lng: 87.319 },
  NOQ: { lat: 26.5, lng: 89.53 }, NFK: { lat: 24.81, lng: 87.92 }, PRR: { lat: 23.332, lng: 86.365 },
  RPH: { lat: 24.17, lng: 87.78 }, RNG: { lat: 23.62, lng: 87.13 }, SGUJ: { lat: 26.71, lng: 88.43 },
  SIU: { lat: 23.91, lng: 87.53 }, JGM: { lat: 22.45, lng: 86.99 },
  // Remaining stations on the Surya network
  PER: { lat: 13.1086, lng: 80.2447 }, NCJ: { lat: 8.1610, lng: 77.4320 }, TJ: { lat: 10.7820, lng: 79.1310 },
  KMU: { lat: 10.9580, lng: 79.3800 }, RMM: { lat: 9.2880, lng: 79.3120 }, TN: { lat: 8.7990, lng: 78.1350 },
  UAM: { lat: 11.4030, lng: 76.6990 }, MTP: { lat: 11.2920, lng: 76.9450 }, KRR: { lat: 10.9570, lng: 78.0810 },
  ALLP: { lat: 9.4930, lng: 76.3280 }, TIR: { lat: 10.9160, lng: 75.9210 }, LPI: { lat: 17.4930, lng: 78.3170 },
  NZB: { lat: 18.6700, lng: 78.0980 }, KRMR: { lat: 18.4390, lng: 79.1290 }, BPQ: { lat: 19.8500, lng: 79.3480 },
  OGL: { lat: 15.5060, lng: 80.0440 }, KDP: { lat: 14.4770, lng: 78.8190 }, NDL: { lat: 15.4860, lng: 78.4840 },
  VZM: { lat: 18.1150, lng: 83.4050 }, SKM: { lat: 18.3300, lng: 83.8620 }, TEL: { lat: 16.2370, lng: 80.6480 },
  CTO: { lat: 13.2100, lng: 79.1000 }, DD: { lat: 18.4660, lng: 74.5820 }, MMR: { lat: 20.2500, lng: 74.4370 },
  BSL: { lat: 21.0480, lng: 75.7880 }, JL: { lat: 21.0040, lng: 75.5630 }, AWB: { lat: 19.8630, lng: 75.3120 },
  NED: { lat: 19.1500, lng: 77.3120 }, MRJ: { lat: 16.8220, lng: 74.6440 }, SNSI: { lat: 19.7680, lng: 74.4800 },
  AK: { lat: 20.7050, lng: 77.0060 }, BD: { lat: 20.8600, lng: 77.7270 }, WR: { lat: 20.7380, lng: 78.5990 },
  LUR: { lat: 18.4050, lng: 76.5600 }, ANG: { lat: 19.0860, lng: 74.7560 }, PBN: { lat: 19.2580, lng: 76.7790 },
  CD: { lat: 19.9530, lng: 79.2960 }, VSG: { lat: 15.4000, lng: 73.8130 }, SBIB: { lat: 23.0720, lng: 72.5870 },
  UDN: { lat: 21.1700, lng: 72.8440 }, BL: { lat: 20.6110, lng: 72.9330 }, RJT: { lat: 22.3110, lng: 70.8040 },
  JAM: { lat: 22.4510, lng: 70.0790 }, BVC: { lat: 21.7640, lng: 72.1460 }, GIMB: { lat: 23.0830, lng: 70.1330 },
  BHUJ: { lat: 23.2490, lng: 69.6720 }, DWK: { lat: 22.2430, lng: 68.9790 }, GNC: { lat: 23.2370, lng: 72.6510 },
  PNU: { lat: 24.1730, lng: 72.4330 }, VRL: { lat: 20.9100, lng: 70.3670 }, GADJ: { lat: 26.8890, lng: 75.8030 },
  AII: { lat: 26.4570, lng: 74.6370 }, JU: { lat: 26.2840, lng: 73.0230 }, UDZ: { lat: 24.5690, lng: 73.7080 },
  BKN: { lat: 28.0170, lng: 73.3120 }, ABR: { lat: 24.4810, lng: 72.7790 }, SWM: { lat: 26.0050, lng: 76.3620 },
  JSM: { lat: 26.8930, lng: 70.9340 }, BHL: { lat: 25.3530, lng: 74.6300 }, COR: { lat: 24.8800, lng: 74.6200 },
  BTE: { lat: 27.2230, lng: 77.4790 }, ANVT: { lat: 28.6510, lng: 77.3150 }, DEE: { lat: 28.6630, lng: 77.1870 },
  FDB: { lat: 28.4110, lng: 77.3150 }, ROK: { lat: 28.8940, lng: 76.5950 }, HSR: { lat: 29.1590, lng: 75.7290 },
  PTA: { lat: 30.3360, lng: 76.3950 }, BTI: { lat: 30.2090, lng: 74.9450 }, PTK: { lat: 32.2730, lng: 75.6370 },
  SML: { lat: 31.1050, lng: 77.1640 }, KLK: { lat: 30.8370, lng: 76.9380 }, UHL: { lat: 31.4560, lng: 76.2700 },
  JAT: { lat: 32.7050, lng: 74.8800 }, SVDK: { lat: 32.9600, lng: 74.9480 }, SINA: { lat: 34.0170, lng: 74.8530 },
  UHP: { lat: 32.9330, lng: 75.1270 }, DDN: { lat: 30.3150, lng: 78.0310 }, HW: { lat: 29.9450, lng: 78.1600 },
  RKSH: { lat: 30.0860, lng: 78.2590 }, KGM: { lat: 29.2640, lng: 79.5440 }, RK: { lat: 29.8650, lng: 77.8940 },
  LJN: { lat: 26.8370, lng: 80.9150 }, BSBS: { lat: 25.2890, lng: 82.9580 }, AF: { lat: 27.1850, lng: 78.0270 },
  GKP: { lat: 26.7570, lng: 83.3810 }, BE: { lat: 28.3550, lng: 79.4210 }, MB: { lat: 28.8240, lng: 78.7600 },
  MTC: { lat: 28.9900, lng: 77.7110 }, AY: { lat: 26.7930, lng: 82.2000 }, SRE: { lat: 29.9640, lng: 77.5520 },
  GD: { lat: 27.1290, lng: 81.9670 }, BUI: { lat: 25.7620, lng: 84.1490 }, INDB: { lat: 22.7170, lng: 75.8680 },
  UJN: { lat: 23.1840, lng: 75.7890 }, JBP: { lat: 23.1650, lng: 79.9500 }, KTE: { lat: 23.8300, lng: 80.3890 },
  STA: { lat: 24.5810, lng: 80.8430 }, KNW: { lat: 21.8240, lng: 76.3540 }, SGO: { lat: 23.8390, lng: 78.7520 },
  REWA: { lat: 24.5120, lng: 81.2840 }, R: { lat: 21.2570, lng: 81.6310 }, BSP: { lat: 22.0800, lng: 82.1430 },
  DURG: { lat: 21.1890, lng: 81.2850 }, RIG: { lat: 21.8960, lng: 83.3940 }, RJPB: { lat: 25.6040, lng: 85.1750 },
  DNR: { lat: 25.5850, lng: 85.0490 }, MFP: { lat: 26.1180, lng: 85.3790 }, DBG: { lat: 26.1520, lng: 85.8970 },
  BGP: { lat: 25.2410, lng: 86.9790 }, BJU: { lat: 25.4620, lng: 85.9890 }, SPJ: { lat: 25.8640, lng: 85.7850 },
  ARA: { lat: 25.5600, lng: 84.6640 }, CPR: { lat: 25.7790, lng: 84.7350 }, RNC: { lat: 23.3480, lng: 85.3310 },
  HTE: { lat: 23.3010, lng: 85.2700 }, TATA: { lat: 22.7700, lng: 86.2050 }, BKSC: { lat: 23.6680, lng: 86.1500 },
  JSME: { lat: 24.5220, lng: 86.6700 }, KOAA: { lat: 22.6030, lng: 88.3860 }, SHM: { lat: 22.5610, lng: 88.3050 },
  NJP: { lat: 26.6830, lng: 88.4430 }, DGR: { lat: 23.4930, lng: 87.3170 }, MLDT: { lat: 25.0110, lng: 88.1330 },
  NCB: { lat: 26.3070, lng: 89.4590 }, BAM: { lat: 19.3170, lng: 84.7880 }, SBP: { lat: 21.4520, lng: 83.9800 },
  ROU: { lat: 22.2270, lng: 84.8640 }, JSG: { lat: 21.8590, lng: 84.0250 }, GHY: { lat: 26.1810, lng: 91.7510 },
  KYQ: { lat: 26.1530, lng: 91.7130 }, DBRG: { lat: 27.4640, lng: 94.9110 }, SCL: { lat: 24.8130, lng: 92.7900 },
  NGC: { lat: 26.4780, lng: 90.5600 }, LMG: { lat: 25.7480, lng: 93.1700 }, FKG: { lat: 26.4880, lng: 93.9600 },
  AGTL: { lat: 23.7980, lng: 91.2760 }, DMV: { lat: 25.9060, lng: 93.7270 }, NHLN: { lat: 27.1040, lng: 93.6940 },
  PDY: { lat: 11.9270, lng: 79.8240 }, MULK: { lat: 13.0910, lng: 74.7930 }, PADD: { lat: 13.1500, lng: 74.7690 },
  BKJ: { lat: 13.4790, lng: 74.7300 }, BYNR: { lat: 13.8660, lng: 74.6540 }, BTJL: { lat: 13.9850, lng: 74.5620 },
  MRDW: { lat: 14.0940, lng: 74.4950 }, HNA: { lat: 14.2800, lng: 74.4490 }, KT: { lat: 14.4240, lng: 74.4180 },
  GOK: { lat: 14.5470, lng: 74.3580 }, ANKL: { lat: 14.6600, lng: 74.3050 }, CGL: { lat: 12.6930, lng: 79.9760 },
  DG: { lat: 10.3570, lng: 77.9810 }, HSRA: { lat: 12.7390, lng: 77.8270 }, KYJ: { lat: 9.1740, lng: 76.5100 },
  KTYM: { lat: 9.5970, lng: 76.5320 }, AWY: { lat: 10.1100, lng: 76.3530 }, VAK: { lat: 8.7370, lng: 76.7110 },
  CHZ: { lat: 17.4490, lng: 78.6130 }, MBNR: { lat: 16.7350, lng: 77.9940 }, KMT: { lat: 17.2470, lng: 80.1520 },
  SLO: { lat: 17.0530, lng: 82.1730 }, KRNT: { lat: 15.8270, lng: 78.0450 }, DMM: { lat: 14.4140, lng: 77.7230 },
  ATP: { lat: 14.6850, lng: 77.5960 }, EE: { lat: 16.7120, lng: 81.1000 }, BVI: { lat: 19.2290, lng: 72.8570 },
  LNL: { lat: 18.7500, lng: 73.4080 }, SVJR: { lat: 18.5310, lng: 73.8490 }, SWV: { lat: 15.8780, lng: 73.8300 },
  KUDL: { lat: 16.0110, lng: 73.6880 }, SNDD: { lat: 16.1320, lng: 73.6230 }, KKW: { lat: 16.2620, lng: 73.7080 },
  RAJP: { lat: 16.6560, lng: 73.5170 }, CHI: { lat: 17.5320, lng: 73.5150 }, KHED: { lat: 17.7180, lng: 73.3970 },
  MNI: { lat: 18.2390, lng: 73.2840 }, ROHA: { lat: 18.4360, lng: 73.1200 }, THVM: { lat: 15.6100, lng: 73.8650 },
  KRMI: { lat: 15.4930, lng: 73.9310 }, CNO: { lat: 15.0050, lng: 74.0450 }, PERN: { lat: 15.7190, lng: 73.7990 },
  BH: { lat: 21.7000, lng: 72.9800 }, VAPI: { lat: 20.3720, lng: 72.9080 }, ANND: { lat: 22.5560, lng: 72.9540 },
  KOTA: { lat: 25.2130, lng: 75.8640 }, AWR: { lat: 27.5640, lng: 76.6080 }, DEC: { lat: 28.5910, lng: 77.1350 },
  GGN: { lat: 28.4600, lng: 77.0080 }, PNP: { lat: 29.3880, lng: 76.9750 }, UMB: { lat: 30.3380, lng: 76.8270 },
  KKDE: { lat: 29.9700, lng: 76.8410 }, REWARI: { lat: 28.1950, lng: 76.6160 }, ASR: { lat: 31.6330, lng: 74.8680 },
  LDH: { lat: 30.9120, lng: 75.8490 }, JUC: { lat: 31.3330, lng: 75.5780 }, DDU: { lat: 25.2810, lng: 83.1200 },
  MTJ: { lat: 27.4800, lng: 77.6740 }, VGLJ: { lat: 25.4460, lng: 78.5690 }, ALJN: { lat: 27.8960, lng: 78.0790 },
  GZB: { lat: 28.6500, lng: 77.4300 }, ETW: { lat: 26.7860, lng: 79.0230 }, RKMP: { lat: 23.2240, lng: 77.4410 },
  ET: { lat: 22.6100, lng: 77.7620 }, RTM: { lat: 23.3420, lng: 75.0430 }, BINA: { lat: 24.1770, lng: 78.1970 },
  GAYA: { lat: 24.8000, lng: 85.0080 }, DHN: { lat: 23.7920, lng: 86.4290 }, SRC: { lat: 22.5870, lng: 88.2660 },
  ASN: { lat: 23.6880, lng: 86.9750 }, KGP: { lat: 22.3390, lng: 87.3260 }, BWN: { lat: 23.2490, lng: 87.8690 },
  BBS: { lat: 20.2670, lng: 85.8430 }, PURI: { lat: 19.8100, lng: 85.8250 }, CTC: { lat: 20.4630, lng: 85.8970 },
  BLS: { lat: 21.4960, lng: 86.9230 }, KUR: { lat: 20.1690, lng: 85.6170 },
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
  const known = STATION_COORDS[code.toUpperCase()];
  if (known) return known;
  const st = getStation(code);
  if (st?.between) {
    // A halt: on the line between its two neighbouring stations.
    const [a, b, f] = st.between;
    const pa = STATION_COORDS[a];
    const pb = STATION_COORDS[b];
    if (pa && pb) {
      // On the drawn track, so a halt on a ghat sits on its bends.
      const span = haltLineSpanKm(a, b) ?? 100;
      const [lat, lng] = pointOnSection(a, b, [pa.lat, pa.lng], [pb.lat, pb.lng], span, f * span);
      return { lat, lng };
    }
  }
  return st && typeof st.lat === "number" && typeof st.lng === "number" ? { lat: st.lat, lng: st.lng } : null;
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

