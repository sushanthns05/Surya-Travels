/**
 * Surya Travels timetable catalogue: every Surya train, bus and route, generated from the corridor tables below.
 * Main corridors use train numbers 9xxxx and branch lines 8xxxx, outside the Indian Railways ranges.
 */
import { NETWORK_CORRIDORS, TRUNK_CORRIDORS } from "./networkCorridors";
import { buildCityLinks, LINK_CC_BASE } from "./cityLinks";
import { classConfig } from "./fareRates";
import LOCAL_LINES from "./localLines.json";
import PASSING_HALTS from "./passingHalts.json";
import BUS_ROADS from "./busRoads.json";
import BUS_ROAD_MARKS from "./busRoadMarks.json";
import {
  getLayout,
  getStation,
  isGhatSection,
  timetableRunMs,
  retimeMargin,
  minutesToTime,
  timeToMinutes,
  type Bus,
  type BusAcType,
  BUS_CORRIDORS,
  type BusCorridor,
  type RoadMarkKind,
  type BusPoint,
  type BusSeatType,
  type Train,
  type TrainClass,
  type TrainStop,
} from "../shared";

export { SURYA_FARE_FACTOR } from "./fareRates";

type StopSpec = [code: string, distanceKm: number, minutesFromStart: number];

/**
 * Surya trains run on Surya's own fast track: they take 75% of a conventional train's running time
 * (a run of 60 minutes on a normal train takes 45 minutes on a Surya train).
 */
export const SURYA_SPEED_FACTOR = 0.75;

/** Major junctions and metro terminals keep a 5-minute halt; every other station has a 2-minute halt. */
export const MAJOR_STATIONS = new Set([
  "SBC", "YPR", "SMVB", "MYS", "UBL", "MAQ", "MAS", "MS", "CBE", "MDU", "ERS", "TVC", "SC", "HYB", "KCG", "BZA", "VSKP",
  "CSMT", "LTT", "MMCT", "PUNE", "NGP", "ADI", "NDLS", "NZM", "HWH", "KOAA", "LKO", "PNBE", "BBS", "JP", "BPL", "ET",
  "GHY", "DDU", "VGLJ", "KLBG", "BGM", "MAO",
]);
export const MAJOR_HALT_MIN = 5;
export const HALT_MIN = 2;
export const haltMinutes = (code: string) => (MAJOR_STATIONS.has(code) ? MAJOR_HALT_MIN : HALT_MIN);

function buildStops(start: string, specs: StopSpec[]): TrainStop[] {
  const startMin = timeToMinutes(start);
  return specs.map(([code, distanceKm, m], i) => {
    const depAbs = startMin + m;
    const isFirst = i === 0;
    const isLast = i === specs.length - 1;
    const halt = isFirst || isLast ? 0 : haltMinutes(code);
    const arrAbs = depAbs - halt;
    return {
      code,
      arrival: isFirst ? null : minutesToTime(arrAbs),
      departure: isLast ? null : minutesToTime(depAbs),
      dayOffset: Math.floor(arrAbs / 1440),
      distanceKm,
    };
  });
}

function reverseSpecs(specs: StopSpec[]): StopSpec[] {
  const [, D, T] = specs[specs.length - 1];
  return [...specs].reverse().map(([c, d, m]) => [c, D - d, T - m] as StopSpec);
}

/** One train pair on a corridor: [name, return-direction name, type, start, return start, classes, pace]. */
type ServiceSpec = [name: string, returnName: string, type: string, start: string, returnStart: string, classes: TrainClass[], pace: number];

interface Corridor {
  cc: number; // corridor code, used in the 9CCxx demo train-number range
  stops: StopSpec[];
  services: ServiceSpec[];
}

const DAILY = [0, 1, 2, 3, 4, 5, 6];

/**
 * Every train below is a fictional Surya Travels demo service with its own unique name and number.
 * Stations and distances are real; timings, classes and availability are SIMULATED.
 */
const CORRIDORS: Corridor[] = [
  // Bengaluru – Mysuru: the 9 stops of every train of this line except the Locals and the OneTime Superfast.
  { cc: 1, stops: [["SBC", 0, 0], ["KGI", 12, 20], ["BID", 29, 38], ["RMGM", 43, 54], ["CPT", 55, 68], ["MAD", 73, 86], ["MYA", 92, 105], ["PANP", 111, 124], ["MYS", 137, 150]], services: [
    ["Surya Palace City Express", "Surya Garden City Express", "Express", "06:00", "15:30", ["CC", "2S"], 1.0],
    ["Surya Mysuru Superfast", "Surya Bengaluru Superfast", "Superfast", "09:45", "18:10", ["EC", "CC", "2S"], 0.85],
    ["Surya Sandalwood Intercity", "Surya Silk City Intercity", "Intercity", "14:20", "06:30", ["CC", "SL", "2S"], 1.05],
    ["Surya Chamundi Hills Mail", "Surya Nandi Hills Mail", "Mail", "19:30", "20:00", ["3A", "SL", "2S"], 1.15],
  ] },
  { cc: 2, stops: [["SBC", 0, 0], ["KJM", 12, 20], ["BWT", 70, 75], ["JTJ", 145, 150], ["KPD", 220, 220], ["AJJ", 290, 285], ["MAS", 362, 350]], services: [
    ["Surya Marina Mail", "Surya Cubbon Mail", "Mail", "22:40", "23:00", ["1A", "2A", "3A", "SL"], 1.1],
    ["Surya Bay of Bengal Superfast", "Surya Deccan Gateway Superfast", "Superfast", "06:00", "17:30", ["EC", "CC", "2S"], 0.85],
    ["Surya Yelagiri Intercity", "Surya Palar Intercity", "Intercity", "13:15", "07:10", ["CC", "SL", "2S"], 1.0],
  ] },
  { cc: 3, stops: [["SBC", 0, 0], ["YPR", 6, 15], ["DMM", 200, 225], ["ATP", 240, 270], ["KRNT", 355, 405], ["MBNR", 480, 530], ["KCG", 610, 665]], services: [
    ["Surya Pearl City Express", "Surya Tech City Express", "Express", "20:00", "18:45", ["2A", "3A", "3E", "SL"], 1.0],
    ["Surya Rayalaseema Superfast", "Surya Hussain Sagar Superfast", "Superfast", "06:30", "06:15", ["CC", "3A", "SL", "2S"], 0.9],
    ["Surya Tungabhadra Mail", "Surya Musi River Mail", "Mail", "22:30", "21:45", ["1A", "2A", "3A", "SL"], 1.1],
  ] },
  { cc: 4, stops: [["CSMT", 0, 0], ["DR", 9, 15], ["TNA", 34, 38], ["KYN", 54, 60], ["LNL", 128, 150], ["SVJR", 189, 195], ["PUNE", 192, 205]], services: [
    ["Surya Lonavala Ghat Express", "Surya Sahyadri Ghat Express", "Express", "07:00", "17:10", ["CC", "2S"], 1.0],
    ["Surya Mula Mutha Superfast", "Surya Arabian Sea Superfast", "Superfast", "06:10", "18:20", ["EC", "CC", "2S"], 0.85],
    ["Surya Peshwa Intercity", "Surya Gateway Intercity", "Intercity", "17:40", "07:15", ["CC", "SL", "2S"], 1.05],
    ["Surya Khandala Night Express", "Surya Shaniwar Night Express", "Express", "22:30", "22:45", ["3A", "SL", "2S"], 1.1],
  ] },
  { cc: 5, stops: [["SC", 0, 0], ["CHZ", 10, 15], ["KZJ", 132, 140], ["WL", 142, 152], ["KMT", 240, 245], ["BZA", 350, 345]], services: [
    ["Surya Krishna Valley Intercity", "Surya Bhagyanagar Intercity", "Intercity", "06:00", "15:30", ["CC", "3A", "SL", "2S"], 1.0],
    ["Surya Kakatiya Superfast", "Surya Amaravati Superfast", "Superfast", "14:45", "06:20", ["EC", "CC", "2S"], 0.85],
    ["Surya Indrakeeladri Express", "Surya Thousand Pillar Express", "Express", "22:10", "22:30", ["2A", "3A", "SL"], 1.15],
  ] },
  { cc: 6, stops: [["MAS", 0, 0], ["AJJ", 69, 60], ["KPD", 129, 105], ["JTJ", 214, 180], ["SA", 334, 280], ["ED", 394, 340], ["TUP", 444, 385], ["CBE", 496, 440]], services: [
    ["Surya Nilgiri Foothills Superfast", "Surya Siruvani Superfast", "Superfast", "06:10", "15:15", ["EC", "CC", "2S"], 0.9],
    ["Surya Noyyal Mail", "Surya Adyar Mail", "Mail", "21:30", "22:00", ["1A", "2A", "3A", "SL"], 1.1],
    ["Surya Shevaroy Intercity", "Surya Bhavani Intercity", "Intercity", "13:00", "06:45", ["CC", "SL", "2S"], 1.0],
  ] },
  { cc: 7, stops: [["SBC", 0, 0], ["KJM", 12, 20], ["HSRA", 40, 50], ["SA", 205, 235], ["ED", 265, 300], ["TUP", 315, 350], ["CBE", 365, 405], ["PGT", 420, 475], ["TCR", 495, 565], ["AWY", 550, 620], ["ERS", 570, 645]], services: [
    ["Surya Malabar Coast Express", "Surya Backwater Express", "Express", "21:00", "18:30", ["2A", "3A", "SL"], 1.0],
    ["Surya Periyar Superfast", "Surya Arabian Gateway Superfast", "Superfast", "06:15", "06:00", ["CC", "3A", "SL", "2S"], 0.9],
    ["Surya Kerala Night Mail", "Surya Karnataka Night Mail", "Mail", "19:15", "20:10", ["1A", "2A", "3A", "SL"], 1.05],
  ] },
  { cc: 8, stops: [["NDLS", 0, 0], ["MTJ", 141, 110], ["KOTA", 465, 340], ["RTM", 730, 560], ["BRC", 993, 780], ["ST", 1122, 885], ["BVI", 1354, 1080], ["DR", 1374, 1100], ["CSMT", 1384, 1120]], services: [
    ["Surya Rajputana Express", "Surya Konkan Gateway Express", "Superfast", "16:30", "17:00", ["1A", "2A", "3A"], 1.0],
    ["Surya Yamuna Superfast", "Surya Marine Drive Superfast", "Superfast", "22:00", "21:30", ["2A", "3A", "3E", "SL"], 1.05],
    ["Surya Chambal Mail", "Surya Narmada Mail", "Mail", "11:00", "11:30", ["2A", "3A", "SL", "2S"], 1.15],
  ] },
  { cc: 9, stops: [["YPR", 0, 0], ["HAS", 170, 195], ["SKLR", 210, 255], ["MAQ", 360, 540]], services: [
    ["Surya Western Ghats Express", "Surya Kudremukh Express", "Express", "21:15", "20:20", ["2A", "3A", "SL"], 1.0],
    ["Surya Shiradi Day Express", "Surya Karavali Day Express", "Express", "07:00", "11:30", ["CC", "SL", "2S"], 1.0],
    ["Surya Hoysala Mail", "Surya Tulunadu Mail", "Mail", "19:50", "18:00", ["3A", "SL", "2S"], 1.1],
  ] },
  { cc: 10, stops: [["NZM", 0, 0], ["AGC", 195, 180], ["VGLJ", 415, 360], ["BPL", 706, 610], ["ET", 798, 705], ["NGP", 1095, 1010], ["SC", 1670, 1600], ["MBNR", 1780, 1720], ["KRNT", 1905, 1850], ["ATP", 2025, 1985], ["DMM", 2065, 2030], ["YPR", 2360, 2300], ["SBC", 2366, 2315]], services: [
    ["Surya Grand Trunk Express", "Surya Southern Star Express", "Superfast", "20:15", "19:20", ["1A", "2A", "3A", "SL"], 1.0],
    ["Surya Capital Link Superfast", "Surya Garden City Link Superfast", "Superfast", "15:50", "16:30", ["1A", "2A", "3A"], 0.92],
    ["Surya Satpura Express", "Surya Nallamala Express", "Express", "09:30", "10:00", ["2A", "3A", "3E", "SL"], 1.08],
  ] },
  { cc: 11, stops: [["UBL", 0, 0], ["DVG", 145, 170], ["ASK", 315, 330], ["TK", 400, 420], ["YPR", 463, 490], ["SBC", 469, 505]], services: [
    ["Surya Unkal Lake Intercity", "Surya Malaprabha Intercity", "Intercity", "06:00", "14:15", ["CC", "2S", "SL"], 1.0],
    ["Surya Uttara Karnataka Express", "Surya Bayaluseeme Express", "Express", "22:00", "22:30", ["2A", "3A", "SL"], 1.05],
    ["Surya Tunga Superfast", "Surya Varada Superfast", "Superfast", "13:30", "06:50", ["EC", "CC", "2S"], 0.85],
  ] },
  { cc: 12, stops: [["NDLS", 0, 0], ["GZB", 25, 35], ["CNB", 440, 300], ["PRYJ", 634, 460], ["DDU", 787, 600], ["GAYA", 990, 780], ["DHN", 1188, 950], ["ASN", 1246, 1010], ["BWN", 1355, 1110], ["HWH", 1450, 1190]], services: [
    ["Surya Ganga Sagar Express", "Surya Hooghly Express", "Superfast", "16:50", "17:05", ["1A", "2A", "3A"], 1.0],
    ["Surya Purvanchal Mail", "Surya Bengal Mail", "Mail", "20:20", "20:00", ["2A", "3A", "SL", "2S"], 1.2],
    ["Surya Kashi Superfast", "Surya Victoria Superfast", "Superfast", "06:40", "08:15", ["2A", "3A", "3E", "SL"], 1.08],
  ] },
  { cc: 13, stops: [["NDLS", 0, 0], ["GZB", 25, 35], ["ALJN", 130, 150], ["ETW", 300, 300], ["CNB", 440, 400], ["LKO", 512, 490]], services: [
    ["Surya Awadh Express", "Surya Indraprastha Express", "Express", "22:15", "22:30", ["1A", "2A", "3A", "SL"], 1.0],
    ["Surya Nawab Superfast", "Surya Dilli Superfast", "Superfast", "06:05", "15:30", ["EC", "CC", "2S"], 0.8],
    ["Surya Lakhnavi Mail", "Surya Qutub Mail", "Mail", "11:45", "10:50", ["3A", "SL", "2S"], 1.15],
  ] },
  { cc: 14, stops: [["MS", 0, 0], ["TBM", 26, 35], ["CGL", 56, 60], ["VM", 159, 150], ["TPJ", 336, 320], ["DG", 430, 410], ["MDU", 495, 480]], services: [
    ["Surya Temple City Express", "Surya Marina Express", "Express", "21:40", "21:20", ["2A", "3A", "SL"], 1.0],
    ["Surya Jasmine City Superfast", "Surya Chola Coast Superfast", "Superfast", "06:30", "07:00", ["CC", "SL", "2S"], 0.9],
    ["Surya Rockfort Intercity", "Surya Kodai Intercity", "Intercity", "13:20", "14:10", ["CC", "2S"], 1.0],
  ] },
  { cc: 15, stops: [["ADI", 0, 0], ["ANND", 64, 60], ["BRC", 100, 100], ["BH", 170, 165], ["ST", 230, 225], ["VAPI", 330, 310], ["BVI", 462, 430], ["MMCT", 492, 470]], services: [
    ["Surya Kankaria Superfast", "Surya Juhu Superfast", "Superfast", "06:00", "06:20", ["EC", "CC", "2S"], 0.85],
    ["Surya Gujarat Coast Mail", "Surya Mahim Mail", "Mail", "21:30", "21:40", ["1A", "2A", "3A", "SL"], 1.1],
    ["Surya Tapti Intercity", "Surya Mahi Intercity", "Intercity", "14:10", "13:40", ["CC", "SL", "2S"], 1.0],
  ] },
  { cc: 16, stops: [["HWH", 0, 0], ["SRC", 6, 10], ["KGP", 116, 110], ["BLS", 234, 210], ["CTC", 410, 380], ["BBS", 437, 410], ["KUR", 456, 440], ["PURI", 500, 490]], services: [
    ["Surya Golden Sands Express", "Surya City of Joy Express", "Express", "22:00", "20:45", ["2A", "3A", "SL"], 1.0],
    ["Surya Kalinga Superfast", "Surya Bengal Coast Superfast", "Superfast", "06:00", "12:40", ["EC", "CC", "2S"], 0.85],
    ["Surya Chilika Mail", "Surya Sundarbans Mail", "Mail", "13:30", "06:10", ["3A", "SL", "2S"], 1.12],
  ] },
  { cc: 17, stops: [["SC", 0, 0], ["KZJ", 132, 140], ["KMT", 240, 245], ["BZA", 350, 345], ["EE", 410, 405], ["RJY", 500, 490], ["SLO", 550, 540], ["VSKP", 700, 690]], services: [
    ["Surya Konaseema Express", "Surya Nizam Express", "Express", "17:15", "17:00", ["1A", "2A", "3A", "SL"], 1.0],
    ["Surya Kailasagiri Superfast", "Surya Banjara Superfast", "Superfast", "06:00", "05:45", ["CC", "3A", "SL", "2S"], 0.9],
    ["Surya Bay Breeze Mail", "Surya Laknavaram Mail", "Mail", "21:45", "21:15", ["2A", "3A", "3E", "SL"], 1.08],
  ] },
  { cc: 18, stops: [["NDLS", 0, 0], ["DEC", 12, 20], ["GGN", 32, 40], ["REWARI", 82, 90], ["AWR", 158, 160], ["JP", 308, 290]], services: [
    ["Surya Pink City Express", "Surya Raisina Express", "Express", "06:05", "17:45", ["EC", "CC", "2S"], 0.9],
    ["Surya Aravalli Superfast", "Surya Chandni Chowk Superfast", "Superfast", "15:00", "06:00", ["CC", "3A", "SL", "2S"], 1.0],
    ["Surya Amber Fort Mail", "Surya Lodhi Garden Mail", "Mail", "22:40", "22:20", ["2A", "3A", "SL"], 1.15],
  ] },
  { cc: 19, stops: [["NDLS", 0, 0], ["PNP", 90, 90], ["KKDE", 160, 150], ["UMB", 200, 185], ["LDH", 313, 290], ["JUC", 370, 345], ["ASR", 450, 430]], services: [
    ["Surya Five Rivers Express", "Surya Red Fort Express", "Express", "07:20", "16:50", ["CC", "SL", "2S"], 1.0],
    ["Surya Sutlej Superfast", "Surya Jantar Mantar Superfast", "Superfast", "16:30", "05:00", ["EC", "CC", "2S"], 0.85],
    ["Surya Beas Mail", "Surya Kurukshetra Mail", "Mail", "21:15", "21:30", ["1A", "2A", "3A", "SL"], 1.1],
  ] },
  { cc: 20, stops: [["ERS", 0, 0], ["KTYM", 65, 70], ["KYJ", 110, 120], ["QLN", 155, 165], ["VAK", 180, 190], ["TVC", 220, 235]], services: [
    ["Surya Vembanad Express", "Surya Kovalam Express", "Express", "06:10", "14:30", ["CC", "SL", "2S"], 1.0],
    ["Surya Ashtamudi Superfast", "Surya Shankhumugham Superfast", "Superfast", "17:30", "06:00", ["EC", "CC", "2S"], 0.85],
    ["Surya Kuttanad Mail", "Surya Neyyar Mail", "Mail", "21:50", "22:15", ["3A", "SL", "2S"], 1.1],
  ] },
  { cc: 21, stops: [["SBC", 0, 0], ["YPR", 6, 15], ["TK", 70, 80], ["ASK", 165, 180], ["DVG", 330, 350], ["UBL", 470, 520], ["MAO", 690, 790]], services: [
    ["Surya Goa Beach Express", "Surya Bengaluru Hills Express", "Express", "20:30", "16:15", ["2A", "3A", "SL"], 1.0],
    ["Surya Dudhsagar Superfast", "Surya Zuari Superfast", "Superfast", "07:00", "06:30", ["CC", "3A", "SL", "2S"], 0.9],
    ["Surya Malnad Mail", "Surya Colva Mail", "Mail", "22:45", "21:30", ["2A", "3A", "SL", "2S"], 1.12],
  ] },
  { cc: 22, stops: [["NDLS", 0, 0], ["MTJ", 141, 120], ["AGC", 195, 170], ["GWL", 313, 270], ["VGLJ", 410, 360], ["BINA", 563, 510], ["RKMP", 698, 620], ["BPL", 704, 640]], services: [
    ["Surya Lake City Superfast", "Surya India Gate Superfast", "Superfast", "06:00", "14:40", ["EC", "CC", "2S"], 0.82],
    ["Surya Betwa Express", "Surya Chambal Valley Express", "Express", "21:30", "21:00", ["1A", "2A", "3A", "SL"], 1.0],
    ["Surya Orchha Mail", "Surya Sanchi Mail", "Mail", "12:10", "10:30", ["3A", "SL", "2S"], 1.12],
  ] },
  // Konkan coast: Mangaluru – Udupi – Kundapura – Byndoor – Bhatkal – Karwar – Madgaon
  { cc: 23, stops: [["MAQ", 0, 0], ["SL", 22, 25], ["MULK", 36, 42], ["PADD", 45, 52], ["UD", 60, 70], ["BKJ", 72, 84], ["KUDA", 88, 102], ["BYNR", 115, 130], ["BTJL", 135, 152], ["MRDW", 150, 168], ["HNA", 170, 190], ["KT", 187, 208], ["GOK", 200, 222], ["ANKL", 215, 238], ["KAWR", 240, 265], ["CNO", 272, 300], ["MAO", 310, 340]], services: [
    ["Surya Karavali Coast Express", "Surya Goa Coast Express", "Express", "05:45", "14:30", ["CC", "SL", "2S"], 1.0],
    ["Surya Mookambika Intercity", "Surya Gokarna Intercity", "Intercity", "13:40", "06:15", ["CC", "2S"], 1.05],
    ["Surya Murdeshwar Mail", "Surya Kali River Mail", "Mail", "22:10", "21:50", ["3A", "SL", "2S"], 1.1],
  ] },
  // Konkan coast: Madgaon – Sawantwadi – Ratnagiri – Chiplun – Panvel – Mumbai LTT
  { cc: 24, stops: [["MAO", 0, 0], ["KRMI", 23, 25], ["THVM", 47, 50], ["PERN", 60, 65], ["SWV", 82, 90], ["KUDL", 106, 115], ["SNDD", 113, 125], ["KKW", 135, 150], ["RAJP", 185, 205], ["RN", 263, 290], ["CHI", 340, 375], ["KHED", 368, 405], ["MNI", 438, 485], ["ROHA", 484, 535], ["PNVL", 560, 625], ["TNA", 585, 660], ["LTT", 595, 680]], services: [
    ["Surya Konkan Kanya Superfast", "Surya Sahyadri Coast Superfast", "Superfast", "06:00", "05:30", ["EC", "CC", "2S"], 0.85],
    ["Surya Sindhudurg Express", "Surya Ratnagiri Express", "Express", "18:30", "22:45", ["2A", "3A", "SL"], 1.0],
    ["Surya Alphonso Mail", "Surya Malvan Mail", "Mail", "21:00", "11:15", ["3A", "SL", "2S"], 1.1],
  ] },
  // Full Konkan Railway: Mangaluru – Kundapura – Karwar – Madgaon – Ratnagiri – Mumbai LTT
  { cc: 25, stops: [["MAQ", 0, 0], ["SL", 22, 25], ["UD", 60, 70], ["KUDA", 88, 102], ["BYNR", 115, 130], ["BTJL", 135, 152], ["MRDW", 150, 168], ["HNA", 170, 190], ["KT", 187, 208], ["ANKL", 215, 238], ["KAWR", 240, 265], ["MAO", 310, 340], ["THVM", 357, 395], ["SWV", 392, 435], ["KUDL", 416, 460], ["KKW", 445, 495], ["RN", 573, 640], ["CHI", 650, 725], ["KHED", 678, 755], ["ROHA", 794, 885], ["PNVL", 870, 975], ["TNA", 895, 1010], ["LTT", 905, 1030]], services: [
    ["Surya Matsyagandha Coast Express", "Surya Mumbai Karavali Express", "Express", "14:20", "15:40", ["2A", "3A", "SL", "2S"], 1.0],
    ["Surya Udupi Krishna Superfast", "Surya Konkan Gateway Superfast", "Superfast", "06:30", "23:05", ["3A", "3E", "SL", "2S"], 0.9],
    ["Surya Yakshagana Night Mail", "Surya Arabian Night Mail", "Mail", "19:45", "17:20", ["1A", "2A", "3A", "SL"], 1.08],
  ] },
  // Bengaluru – Hassan – Mangaluru – Udupi – Kundapura – Byndoor – Bhatkal – Murdeshwar – Karwar
  { cc: 26, stops: [["SBC", 0, 0], ["YPR", 6, 15], ["KNGL", 73, 95], ["CNPT", 147, 170], ["HAS", 183, 240], ["SKLR", 225, 300], ["MAJN", 359, 570], ["SL", 381, 600], ["UD", 419, 640], ["KUDA", 447, 672], ["BYNR", 474, 700], ["BTJL", 494, 722], ["MRDW", 509, 738], ["HNA", 529, 760], ["KT", 546, 778], ["GOK", 559, 792], ["ANKL", 574, 808], ["KAWR", 599, 835]], services: [
    ["Surya Panchaganga Express", "Surya Karwar Bengaluru Express", "Express", "19:00", "18:15", ["2A", "3A", "SL", "2S"], 1.0],
    ["Surya Kollur Superfast", "Surya Sahyadri Ghat Superfast", "Superfast", "07:10", "06:40", ["CC", "3A", "SL", "2S"], 0.9],
    ["Surya Kodachadri Night Mail", "Surya Netravati Night Mail", "Mail", "21:30", "20:45", ["1A", "2A", "3A", "SL"], 1.08],
  ] },
  // Direct Bengaluru – Karwar (limited stops)
  { cc: 27, stops: [["SBC", 0, 0], ["KNGL", 73, 85], ["CNPT", 147, 160], ["HAS", 183, 225], ["MAJN", 359, 525], ["UD", 419, 590], ["KUDA", 447, 618], ["MRDW", 509, 680], ["KT", 546, 716], ["GOK", 559, 730], ["KAWR", 599, 770]], services: [
    ["Surya Karwar Direct Superfast", "Surya Bengaluru Direct Superfast", "Superfast", "20:15", "19:30", ["1A", "2A", "3A", "SL"], 1.0],
  ] },
  // Direct Bengaluru – Murdeshwar (limited stops)
  { cc: 28, stops: [["SBC", 0, 0], ["HAS", 183, 225], ["MAJN", 359, 525], ["UD", 419, 590], ["KUDA", 447, 618], ["BYNR", 474, 645], ["BTJL", 494, 666], ["MRDW", 509, 682]], services: [
    ["Surya Murdeshwar Direct Express", "Surya Murdeshwar Bengaluru Express", "Express", "21:00", "20:00", ["2A", "3A", "SL", "2S"], 1.0],
  ] },
  // Bengaluru – Kunigal – Hassan – Sakleshpur ghat – Subrahmanya Road – Puttur – Bantwal – Surathkal (bypassing
  // Mangaluru) – Mulki – Udupi – Barkur – Kundapura – Byndoor – Bhatkal – Murdeshwar – Honnavar – Kumta – Gokarna – Karwar
  { cc: 37, stops: [["SBC", 0, 0], ["YPR", 6, 10], ["KNGL", 73, 62], ["CNPT", 147, 119], ["HAS", 180, 160], ["SKLR", 222, 210], ["SBHR", 332, 390], ["PUT", 375, 438], ["BANT", 399, 469], ["SL", 437, 525], ["MULK", 449, 536], ["UD", 495, 566], ["BKJ", 518, 590], ["KUDA", 540, 615], ["BYNR", 587, 636], ["BTJL", 609, 658], ["MRDW", 630, 674], ["HNA", 666, 694], ["KT", 686, 712], ["GOK", 712, 727], ["ANKL", 723, 740], ["KAWR", 763, 815]], services: [
    ["Surya Kukke Karwar Express", "Surya Kukke Bengaluru Express", "Express", "22:15", "21:15", ["2A", "3A", "SL", "2S"], 1.0],
    ["Surya Kumaradhara Superfast", "Surya Kali Nadi Superfast", "Superfast", "09:00", "08:00", ["CC", "3A", "SL", "2S"], 0.9],
    ["Surya Bisle Ghat Night Mail", "Surya Gokarna Night Mail", "Mail", "16:30", "15:30", ["1A", "2A", "3A", "SL"], 1.08],
  ] },
  // Surya Kaveri–Konkan line: Bengaluru – Kengeri – Mandya – Mysuru – Krishnarajanagara – Holenarasipur – Hassan –
  // Sakleshpur ghat – Subrahmanya Road – Puttur – Bantwal – Surathkal – Mulki – Udupi – Barkur – Kundapura – Byndoor –
  // Bhatkal – Murdeshwar – Honnavar – Kumta – Gokarna – Ankola – Karwar. Serves Kengeri, Mandya and Mysuru directly.
  { cc: 38, stops: [["SBC", 0, 0], ["KGI", 12, 20], ["MYA", 93, 90], ["MYS", 138, 140], ["KRNR", 176, 178], ["HLN", 222, 220], ["HAS", 256, 252], ["SKLR", 298, 302], ["SBHR", 408, 482], ["PUT", 451, 530], ["BANT", 475, 561], ["SL", 513, 617], ["MULK", 525, 628], ["UD", 571, 658], ["BKJ", 594, 682], ["KUDA", 616, 707], ["BYNR", 663, 728], ["BTJL", 685, 750], ["MRDW", 706, 766], ["HNA", 742, 786], ["KT", 762, 804], ["GOK", 788, 819], ["ANKL", 799, 832], ["KAWR", 839, 907]], services: [
    ["Surya Kaveri Konkan Express", "Surya Konkan Kaveri Express", "Express", "21:30", "20:15", ["2A", "3A", "SL", "2S"], 1.0],
    ["Surya Hemavathi Superfast", "Surya Souparnika Superfast", "Superfast", "06:40", "06:20", ["CC", "3A", "SL", "2S"], 0.9],
    ["Surya Kollur Mookambika Mail", "Surya Chamundeshwari Mail", "Mail", "17:20", "16:40", ["1A", "2A", "3A", "SL"], 1.08],
  ] },
  // Surya SMVT coastal line via Mysuru: SMVT Bengaluru – Cantonment – KSR – Kengeri – Ramanagaram – Channapatna – Mandya –
  // Mysuru – Hassan – Sakleshpur ghat – Subrahmanya Road – Puttur – Mangaluru – Udupi – Kundapura – Byndoor – Bhatkal –
  // Murdeshwar – Honnavar – Kumta – Gokarna Road – Ankola – Karwar. One dedicated train each to Karwar, Honnavar and Murdeshwar.
  { cc: 39, stops: [["SMVB", 0, 0], ["BNC", 6, 12], ["SBC", 11, 24], ["KGI", 23, 42], ["RMGM", 56, 72], ["CPT", 67, 83], ["MYA", 104, 113], ["MYS", 149, 160], ["KRNR", 187, 198], ["HLN", 233, 240], ["HAS", 267, 272], ["SKLR", 309, 322], ["SBHR", 419, 502], ["PUT", 462, 550], ["BANT", 486, 581], ["MAJN", 506, 604], ["MAQ", 511, 616], ["SL", 531, 640], ["MULK", 543, 651], ["UD", 589, 681], ["BKJ", 612, 705], ["KUDA", 634, 730], ["BYNR", 681, 751], ["BTJL", 703, 773], ["MRDW", 724, 789], ["HNA", 760, 809], ["KT", 780, 827], ["GOK", 806, 842], ["ANKL", 817, 855], ["KAWR", 857, 930]], services: [
    ["Surya SMVT Karwar Coastal Express", "Surya Karwar SMVT Coastal Express", "Express", "20:00", "17:30", ["2A", "3A", "SL", "2S"], 1.0],
  ] },
  { cc: 40, stops: [["SMVB", 0, 0], ["BNC", 6, 12], ["SBC", 11, 24], ["KGI", 23, 42], ["RMGM", 56, 72], ["CPT", 67, 83], ["MYA", 104, 113], ["MYS", 149, 160], ["KRNR", 187, 198], ["HLN", 233, 240], ["HAS", 267, 272], ["SKLR", 309, 322], ["SBHR", 419, 502], ["PUT", 462, 550], ["BANT", 486, 581], ["MAJN", 506, 604], ["MAQ", 511, 616], ["SL", 531, 640], ["MULK", 543, 651], ["UD", 589, 681], ["BKJ", 612, 705], ["KUDA", 634, 730], ["BYNR", 681, 751], ["BTJL", 703, 773], ["MRDW", 724, 789], ["HNA", 760, 809]], services: [
    ["Surya SMVT Honnavar Sharavathi Express", "Surya Honnavar SMVT Sharavathi Express", "Express", "21:15", "19:10", ["2A", "3A", "SL", "2S"], 1.0],
  ] },
  { cc: 41, stops: [["SMVB", 0, 0], ["BNC", 6, 12], ["SBC", 11, 24], ["KGI", 23, 42], ["RMGM", 56, 72], ["CPT", 67, 83], ["MYA", 104, 113], ["MYS", 149, 160], ["KRNR", 187, 198], ["HLN", 233, 240], ["HAS", 267, 272], ["SKLR", 309, 322], ["SBHR", 419, 502], ["PUT", 462, 550], ["BANT", 486, 581], ["MAJN", 506, 604], ["MAQ", 511, 616], ["SL", 531, 640], ["MULK", 543, 651], ["UD", 589, 681], ["BKJ", 612, 705], ["KUDA", 634, 730], ["BYNR", 681, 751], ["BTJL", 703, 773], ["MRDW", 724, 789]], services: [
    ["Surya SMVT Murudeshwara Express", "Surya Murudeshwara SMVT Express", "Express", "22:20", "20:00", ["3A", "SL", "2S"], 1.0],
  ] },
  // Surya Malnad line: Bengaluru – Shivamogga – Sagar – Siddapur – Sirsi – Yellapur – Hubballi
  { cc: 29, stops: [["SBC", 0, 0], ["TK", 70, 75], ["ASK", 165, 160], ["SMET", 275, 275], ["SAGR", 345, 350], ["SDPR", 385, 395], ["SRSI", 415, 430], ["YLP", 465, 485], ["UBL", 535, 560]], services: [
    ["Surya Sirsi Marikamba Express", "Surya Malnad Bengaluru Express", "Express", "22:00", "21:15", ["2A", "3A", "SL", "2S"], 1.0],
    ["Surya Jog Falls Intercity", "Surya Sahyadri Intercity", "Intercity", "06:15", "06:00", ["CC", "2S"], 0.92],
    ["Surya Banavasi Mail", "Surya Kadamba Mail", "Mail", "13:30", "12:45", ["3A", "SL", "2S"], 1.1],
  ] },
  // Surya Sirsi coast link: Kumta – Sirsi – Haveri – Ranibennur – Davangere
  { cc: 30, stops: [["KT", 0, 0], ["SRSI", 65, 80], ["HVR", 145, 165], ["RNR", 175, 200], ["DVG", 215, 245]], services: [
    ["Surya Kumta Sirsi Intercity", "Surya Davangere Coast Intercity", "Intercity", "07:00", "15:30", ["CC", "2S"], 1.0],
  ] },
  // Surya Kalyana-Karnataka line: Bengaluru – Ballari – Sindhanur – Raichur – Yadgir – Kalaburagi – Humnabad – Bidar
  { cc: 31, stops: [["SBC", 0, 0], ["TK", 70, 75], ["CTA", 200, 200], ["BAY", 305, 320], ["SNDR", 385, 405], ["RC", 440, 465], ["YG", 510, 540], ["SDB", 565, 600], ["KLBG", 590, 630], ["HMBD", 645, 690], ["BSKL", 680, 725], ["BIDR", 715, 765]], services: [
    ["Surya Kalyana Karnataka Express", "Surya Bidar Bengaluru Express", "Express", "20:30", "18:45", ["1A", "2A", "3A", "SL"], 1.0],
    ["Surya Raichur Superfast", "Surya Krishna Valley Superfast", "Superfast", "06:00", "05:30", ["CC", "3A", "SL", "2S"], 0.88],
    ["Surya Sharana Basaveshwara Mail", "Surya Bahmani Fort Mail", "Mail", "14:15", "13:00", ["3A", "SL", "2S"], 1.1],
  ] },
  // Surya Tungabhadra line: Hubballi – Gadag – Koppal – Gangavathi – Sindhanur – Lingasugur – Raichur
  { cc: 32, stops: [["UBL", 0, 0], ["GDG", 60, 65], ["KBL", 115, 125], ["GVT", 145, 160], ["SNDR", 185, 205], ["LSGR", 220, 245], ["RC", 270, 300]], services: [
    ["Surya Tungabhadra Express", "Surya Raichur Hubballi Express", "Express", "08:00", "15:00", ["CC", "SL", "2S"], 1.0],
  ] },
  // Surya Krishna line: Belagavi – Gokak – Mudhol – Jamkhandi – Bagalkot – Vijayapura – Sindagi – Kalaburagi
  { cc: 33, stops: [["BGM", 0, 0], ["GKK", 60, 70], ["MUDL", 115, 130], ["JKD", 135, 155], ["BGK", 185, 205], ["BJP", 265, 290], ["SNDG", 330, 360], ["KLBG", 415, 450]], services: [
    ["Surya Krishna Basin Express", "Surya Kalaburagi Belagavi Express", "Express", "06:45", "14:20", ["CC", "3A", "SL", "2S"], 1.0],
    ["Surya Gol Gumbaz Night Mail", "Surya Kittur Rani Night Mail", "Mail", "21:45", "21:30", ["2A", "3A", "SL"], 1.1],
  ] },
  // Surya Chalukya line: Hubballi – Gadag – Badami – Bagalkot – Ilkal – Kushtagi – Koppal
  { cc: 34, stops: [["UBL", 0, 0], ["GDG", 60, 65], ["BDM", 125, 140], ["BGK", 160, 180], ["ILKL", 215, 240], ["KSTG", 245, 275], ["KBL", 290, 325]], services: [
    ["Surya Chalukya Heritage Express", "Surya Pattadakal Express", "Express", "07:30", "14:45", ["CC", "2S"], 1.0],
  ] },
  // Surya Bhima line: Vijayapura – Indi – Kalaburagi – Shahabad – Yadgir – Shorapur
  { cc: 35, stops: [["BJP", 0, 0], ["INDI", 55, 65], ["KLBG", 165, 190], ["SDB", 190, 220], ["YG", 245, 285], ["SRPR", 290, 340]], services: [
    ["Surya Bhima River Intercity", "Surya Shorapur Intercity", "Intercity", "07:15", "15:15", ["CC", "2S"], 1.0],
  ] },
  // Surya Athani link: Belagavi – Athani – Vijayapura
  { cc: 36, stops: [["BGM", 0, 0], ["ATHN", 140, 160], ["BJP", 230, 265]], services: [
    ["Surya Athani Link Express", "Surya Vijayapura Belagavi Link", "Express", "10:00", "17:30", ["CC", "2S"], 1.0],
  ] },
  // Kalaburagi (Gulbarga): SMVT Bengaluru – Kalaburagi on the Kalyana Karnataka line.
  { cc: 42, stops: [["SMVB", 0, 0], ["BNC", 6, 12], ["SBC", 11, 24], ["TK", 81, 99], ["CTA", 211, 224], ["BAY", 316, 344], ["SNDR", 396, 429], ["RC", 451, 489], ["YG", 521, 564], ["SDB", 576, 624], ["KLBG", 601, 654]], services: [
    ["Surya SMVT Kalaburagi Express", "Surya Kalaburagi SMVT Express", "Express", "22:00", "20:15", ["1A", "2A", "3A", "SL"], 1.0],
  ] },
  // Kalaburagi – Mangaluru: Kalyana Karnataka to the coast via Hosapete, Davangere, Hassan and the Shiradi ghat.
  { cc: 43, stops: [["KLBG", 0, 0], ["YG", 80, 85], ["RC", 150, 160], ["BAY", 285, 300], ["HPT", 350, 370], ["DVG", 480, 505], ["ASK", 630, 665], ["HAS", 677, 715], ["SKLR", 719, 765], ["SBHR", 829, 945], ["PUT", 872, 993], ["BANT", 896, 1024], ["MAJN", 916, 1047], ["MAQ", 921, 1059]], services: [
    ["Surya Kalaburagi Karavali Express", "Surya Karavali Kalaburagi Express", "Express", "15:30", "16:00", ["2A", "3A", "SL", "2S"], 1.0],
  ] },
];


// ───────────── timetable expansion: 5+ services per corridor, 10+ on busy corridors ─────────────

const BUSY_CORRIDORS = new Set([1, 2, 3, 4, 5, 8, 12, 13, 15, 18, 26, 31]);
/** Dedicated single-train services: not expanded to the usual 5 per corridor. */
const SINGLE_SERVICE_CORRIDORS = new Set([27, 28, 39, 40, 41]);

const NAME_POOL = (
  "Peacock Hornbill Myna Bulbul Sarus Flamingo Koel Oriole Hoopoe Drongo Barbet Egret Heron Ibis Kite Falcon Eagle Swift Swallow Sparrow " +
  "Pelican Stork Kestrel Shrike Robin Lark Wagtail Sunbird Minivet Parakeet Pitta Trogon Nightjar Owlet Cormorant Darter Lapwing Plover Tern Crane " +
  "Hawk Osprey Magpie Babbler Warbler Tailorbird Weaver Munia Starling Thrush Flycatcher Woodpecker Partridge Quail " +
  "Lotus Marigold Hibiscus Champak Parijat Mogra Kanakambaram Tulip Orchid Lily Rose Sunflower Bougainvillea Gulmohar Palash Kadamba Ixora " +
  "Plumeria Magnolia Lavender Daisy Dahlia Aster Cosmos Zinnia Petunia Poppy Iris Camellia " +
  "Banyan Neem Peepal Teak Sal Deodar Ashoka Amaltas Arjuna Mahogany Tamarind Areca Bamboo Cedar Pine Oak Rosewood Jamun Jackfruit Casuarina Palmyra " +
  "Emerald Sapphire Ruby Coral Topaz Amber Opal Garnet Onyx Jade Turquoise Crystal Diamond Saffron Indigo Vermilion Ivory Golden Silver Copper Bronze " +
  "Dawn Dusk Twilight Aurora Comet Meteor Nebula Galaxy Orion Polaris Sirius Vega Rohini Ashwini Bharani Krittika Swati Chitra Vishakha Anuradha " +
  "Jyeshtha Revati Shravan Monsoon Rainbow Thunder Breeze Horizon Zenith Equinox Solstice Daybreak Sunrise Sunset Moonlight Starlight Skyline Cloud Mist Dew " +
  "Pragati Sankalp Vijay Utsav Anand Shanti Prerna Udaan Sangam Milan Abhiyan Darshan Saarthi Sahyog Samarth Swagat Vandan Gaurav Navyug Nirmal " +
  "Ujjwal Akash Prithvi Agni Vayu Tiger Leopard Elephant Gaur Nilgai Blackbuck Cheetal Sambar Langur Dolphin Turtle Panther Lion"
).split(" ");

const EXTRA_TYPES = ["Express", "Superfast", "Intercity", "Mail"] as const;
const EXTRA_PACE: Record<(typeof EXTRA_TYPES)[number], number> = { Express: 1.0, Superfast: 0.88, Intercity: 1.03, Mail: 1.12 };
/** Departure slots spread across the day; long-distance corridors lean towards evening departures. */
const SHORT_SLOTS = ["05:20", "07:40", "08:50", "11:10", "12:30", "15:50", "17:10", "18:40", "20:50", "23:10"];
const LONG_SLOTS = ["05:50", "08:20", "10:40", "13:10", "15:30", "17:40", "18:50", "21:40", "22:50", "23:40"];

function extraClasses(type: (typeof EXTRA_TYPES)[number], km: number): TrainClass[] {
  if (km < 400) return type === "Mail" ? ["3A", "SL", "2S"] : type === "Superfast" ? ["EC", "CC", "2S"] : ["CC", "SL", "2S"];
  if (type === "Superfast") return ["1A", "2A", "3A", "SL"];
  if (type === "Intercity") return ["CC", "3A", "SL", "2S"];
  if (type === "Mail") return ["2A", "3A", "SL", "2S"];
  return ["2A", "3A", "3E", "SL"];
}

/** Adds uniquely named Surya services until each corridor has its target count (per direction). */
function expandCorridors(corridors: Corridor[]): Corridor[] {
  const used = new Set(corridors.flatMap((c) => c.services.flatMap((s) => [s[0], s[1]])));
  let w = 0;
  const nextName = (type: string) => {
    for (;;) {
      const word = NAME_POOL[w % NAME_POOL.length];
      const suffix = w >= NAME_POOL.length ? ` ${["Link", "Flyer", "Arrow", "Star"][Math.floor(w / NAME_POOL.length) - 1] ?? "Special"}` : "";
      w++;
      const name = `Surya ${word}${suffix} ${type}`;
      if (!used.has(name)) {
        used.add(name);
        return name;
      }
    }
  };
  return corridors.map((c) => {
    const target = SINGLE_SERVICE_CORRIDORS.has(c.cc) ? c.services.length : BUSY_CORRIDORS.has(c.cc) ? 10 : 5;
    const km = c.stops[c.stops.length - 1][1];
    const slots = km < 400 ? SHORT_SLOTS : LONG_SLOTS;
    const takenOut = new Set(c.services.map((s) => s[3]));
    const takenRet = new Set(c.services.map((s) => s[4]));
    const services = [...c.services];
    let i = 0;
    while (services.length < target) {
      const type = EXTRA_TYPES[(c.cc + services.length) % EXTRA_TYPES.length];
      const start = slots.find((t, k) => k >= i % slots.length && !takenOut.has(t)) ?? slots.find((t) => !takenOut.has(t))!;
      const ret = [...slots].reverse().find((t) => !takenRet.has(t))!;
      takenOut.add(start);
      takenRet.add(ret);
      services.push([nextName(type), nextName(type), type, start, ret, extraClasses(type, km), EXTRA_PACE[type]]);
      i += 3;
    }
    return { ...c, services };
  });
}

// Branch lines serving the stations added from the Surya stations report (5 services each way, numbered 8xxxx).
const BASE_CORRIDORS = [...expandCorridors(CORRIDORS), ...(NETWORK_CORRIDORS as Corridor[]), ...(TRUNK_CORRIDORS as Corridor[])];

// Surya Link lines: direct trains between major cities no line above connects (5 services each way, 7xxxx).
const LINK_SERVICES: [label: string, type: (typeof EXTRA_TYPES)[number]][] = [
  ["Superfast", "Superfast"],
  ["Express", "Express"],
  ["Intercity", "Intercity"],
  ["Mail", "Mail"],
  ["Night Express", "Express"],
];
const usedNames = new Set(BASE_CORRIDORS.flatMap((c) => c.services.flatMap((s) => [s[0], s[1]])));
const uniqueName = (name: string) => {
  let n = name;
  for (let k = 2; usedNames.has(n); k++) n = `${name} ${k === 2 ? "Link" : `Link ${k}`}`;
  usedNames.add(n);
  return n;
};
const LINK_CORRIDORS: Corridor[] = buildCityLinks<ServiceSpec>(BASE_CORRIDORS, (a, b, km) => {
  const slots = km < 400 ? SHORT_SLOTS : LONG_SLOTS;
  return LINK_SERVICES.map(([label, type], s) => [
    uniqueName(`Surya ${a}–${b} ${label}`),
    uniqueName(`Surya ${b}–${a} ${label}`),
    type,
    slots[s * 2]!,
    slots[s * 2 + 1]!,
    extraClasses(type, km),
    EXTRA_PACE[type],
  ]);
});
/**
 * Surya Local (MEMU) lines: the only trains that stop at the substations (halts); Express and Superfast trains
 * on the same lines run through them. Kept out of the network used to route link trains, so no other train
 * ever calls at a halt.
 */
const LOCAL_CORRIDORS: Corridor[] = [
  // Surya Local (MEMU) lines: the only trains that stop at the substations (halts); Express and Superfast
  // trains on the same lines run through them.
  // Bengaluru–Mysuru Local: stops at every station and halt on the way.
  { cc: 50, stops: [["SBC", 0, 0], ["KGI", 12, 17], ["HJL", 22, 31], ["BID", 33, 46], ["RMGM", 45, 63], ["CPT", 56, 78], ["MAD", 72, 101], ["MYA", 93, 130], ["PANP", 111, 156], ["SRGP", 124, 174], ["MYS", 138, 193]], services: [
    ["Surya Bengaluru–Mysuru Local 1", "Surya Bengaluru–Mysuru Local 1", "Local", "05:30", "05:45", ["2S"], 1.0],
    ["Surya Bengaluru–Mysuru Local 2", "Surya Bengaluru–Mysuru Local 2", "Local", "08:00", "08:15", ["2S"], 1.0],
    ["Surya Bengaluru–Mysuru Local 3", "Surya Bengaluru–Mysuru Local 3", "Local", "10:30", "11:00", ["2S"], 1.0],
    ["Surya Bengaluru–Mysuru Local 4", "Surya Bengaluru–Mysuru Local 4", "Local", "13:30", "14:00", ["2S"], 1.0],
    ["Surya Bengaluru–Mysuru Local 5", "Surya Bengaluru–Mysuru Local 5", "Local", "16:30", "17:00", ["2S"], 1.0],
    ["Surya Bengaluru–Mysuru Local 6", "Surya Bengaluru–Mysuru Local 6", "Local", "19:30", "20:00", ["2S"], 1.0],
  ] },
  // Bengaluru–Tumakuru Local: stops at every station and halt on the way.
  { cc: 51, stops: [["SBC", 0, 0], ["YPR", 6, 8], ["CBV", 15, 21], ["DBS", 50, 70], ["KIAT", 66, 92], ["TK", 70, 98]], services: [
    ["Surya Bengaluru–Tumakuru Local 1", "Surya Bengaluru–Tumakuru Local 1", "Local", "05:30", "05:45", ["2S"], 1.0],
    ["Surya Bengaluru–Tumakuru Local 2", "Surya Bengaluru–Tumakuru Local 2", "Local", "08:00", "08:15", ["2S"], 1.0],
    ["Surya Bengaluru–Tumakuru Local 3", "Surya Bengaluru–Tumakuru Local 3", "Local", "10:30", "11:00", ["2S"], 1.0],
    ["Surya Bengaluru–Tumakuru Local 4", "Surya Bengaluru–Tumakuru Local 4", "Local", "13:30", "14:00", ["2S"], 1.0],
    ["Surya Bengaluru–Tumakuru Local 5", "Surya Bengaluru–Tumakuru Local 5", "Local", "16:30", "17:00", ["2S"], 1.0],
    ["Surya Bengaluru–Tumakuru Local 6", "Surya Bengaluru–Tumakuru Local 6", "Local", "19:30", "20:00", ["2S"], 1.0],
  ] },
  // Bengaluru–Bangarapet Local: stops at every station and halt on the way.
  { cc: 52, stops: [["SBC", 0, 0], ["KJM", 12, 17], ["DVI", 30, 42], ["MLO", 50, 70], ["TCL", 60, 84], ["BWT", 70, 98]], services: [
    ["Surya Bengaluru–Bangarapet Local 1", "Surya Bengaluru–Bangarapet Local 1", "Local", "05:30", "05:45", ["2S"], 1.0],
    ["Surya Bengaluru–Bangarapet Local 2", "Surya Bengaluru–Bangarapet Local 2", "Local", "08:00", "08:15", ["2S"], 1.0],
    ["Surya Bengaluru–Bangarapet Local 3", "Surya Bengaluru–Bangarapet Local 3", "Local", "10:30", "11:00", ["2S"], 1.0],
    ["Surya Bengaluru–Bangarapet Local 4", "Surya Bengaluru–Bangarapet Local 4", "Local", "13:30", "14:00", ["2S"], 1.0],
    ["Surya Bengaluru–Bangarapet Local 5", "Surya Bengaluru–Bangarapet Local 5", "Local", "16:30", "17:00", ["2S"], 1.0],
    ["Surya Bengaluru–Bangarapet Local 6", "Surya Bengaluru–Bangarapet Local 6", "Local", "19:30", "20:00", ["2S"], 1.0],
  ] },
  // Bengaluru–Hosur Local: stops at every station and halt on the way.
  { cc: 53, stops: [["SBC", 0, 0], ["KJM", 12, 17], ["CRLM", 25, 35], ["HLE", 32, 45], ["AEK", 37, 52], ["HSRA", 40, 56]], services: [
    ["Surya Bengaluru–Hosur Local 1", "Surya Bengaluru–Hosur Local 1", "Local", "05:30", "05:45", ["2S"], 1.0],
    ["Surya Bengaluru–Hosur Local 2", "Surya Bengaluru–Hosur Local 2", "Local", "08:00", "08:15", ["2S"], 1.0],
    ["Surya Bengaluru–Hosur Local 3", "Surya Bengaluru–Hosur Local 3", "Local", "10:30", "11:00", ["2S"], 1.0],
    ["Surya Bengaluru–Hosur Local 4", "Surya Bengaluru–Hosur Local 4", "Local", "13:30", "14:00", ["2S"], 1.0],
    ["Surya Bengaluru–Hosur Local 5", "Surya Bengaluru–Hosur Local 5", "Local", "16:30", "17:00", ["2S"], 1.0],
    ["Surya Bengaluru–Hosur Local 6", "Surya Bengaluru–Hosur Local 6", "Local", "19:30", "20:00", ["2S"], 1.0],
  ] },
  // Mangaluru–Kundapura Local: stops at every station and halt on the way.
  { cc: 54, stops: [["MAQ", 0, 0], ["TOK", 15, 21], ["SL", 22, 31], ["MULK", 36, 50], ["PADD", 45, 63], ["INJE", 54, 76], ["UD", 60, 84], ["BKJ", 72, 101], ["KUDA", 88, 123]], services: [
    ["Surya Mangaluru–Kundapura Local 1", "Surya Mangaluru–Kundapura Local 1", "Local", "05:30", "05:45", ["2S"], 1.0],
    ["Surya Mangaluru–Kundapura Local 2", "Surya Mangaluru–Kundapura Local 2", "Local", "08:00", "08:15", ["2S"], 1.0],
    ["Surya Mangaluru–Kundapura Local 3", "Surya Mangaluru–Kundapura Local 3", "Local", "10:30", "11:00", ["2S"], 1.0],
    ["Surya Mangaluru–Kundapura Local 4", "Surya Mangaluru–Kundapura Local 4", "Local", "13:30", "14:00", ["2S"], 1.0],
    ["Surya Mangaluru–Kundapura Local 5", "Surya Mangaluru–Kundapura Local 5", "Local", "16:30", "17:00", ["2S"], 1.0],
    ["Surya Mangaluru–Kundapura Local 6", "Surya Mangaluru–Kundapura Local 6", "Local", "19:30", "20:00", ["2S"], 1.0],
  ] },
  // Kundapura–Karwar Local: stops at every station and halt on the way.
  { cc: 55, stops: [["KUDA", 0, 0], ["SNPR", 9, 13], ["BJUR", 18, 25], ["BYNR", 27, 38], ["SHRR", 37, 52], ["BTJL", 47, 66], ["MRDW", 62, 87], ["MNKI", 72, 101], ["HNA", 82, 115], ["KT", 99, 139], ["MRJN", 106, 148], ["GOK", 112, 157], ["ANKL", 127, 178], ["KAWR", 152, 213]], services: [
    ["Surya Kundapura–Karwar Local 1", "Surya Kundapura–Karwar Local 1", "Local", "05:30", "05:45", ["2S"], 1.0],
    ["Surya Kundapura–Karwar Local 2", "Surya Kundapura–Karwar Local 2", "Local", "08:00", "08:15", ["2S"], 1.0],
    ["Surya Kundapura–Karwar Local 3", "Surya Kundapura–Karwar Local 3", "Local", "10:30", "11:00", ["2S"], 1.0],
    ["Surya Kundapura–Karwar Local 4", "Surya Kundapura–Karwar Local 4", "Local", "13:30", "14:00", ["2S"], 1.0],
    ["Surya Kundapura–Karwar Local 5", "Surya Kundapura–Karwar Local 5", "Local", "16:30", "17:00", ["2S"], 1.0],
    ["Surya Kundapura–Karwar Local 6", "Surya Kundapura–Karwar Local 6", "Local", "19:30", "20:00", ["2S"], 1.0],
  ] },
  // Hassan–Mangaluru Local: stops at every station and halt on the way.
  { cc: 56, stops: [["HAS", 0, 0], ["SKLR", 42, 59], ["DNGL", 60, 84], ["SBHR", 152, 213], ["KDBL", 170, 238], ["PUT", 195, 273], ["BANT", 219, 307], ["FRGP", 228, 319], ["MAJN", 239, 335]], services: [
    ["Surya Hassan–Mangaluru Local 1", "Surya Hassan–Mangaluru Local 1", "Local", "05:30", "05:45", ["2S"], 1.0],
    ["Surya Hassan–Mangaluru Local 2", "Surya Hassan–Mangaluru Local 2", "Local", "08:00", "08:15", ["2S"], 1.0],
    ["Surya Hassan–Mangaluru Local 3", "Surya Hassan–Mangaluru Local 3", "Local", "10:30", "11:00", ["2S"], 1.0],
    ["Surya Hassan–Mangaluru Local 4", "Surya Hassan–Mangaluru Local 4", "Local", "13:30", "14:00", ["2S"], 1.0],
    ["Surya Hassan–Mangaluru Local 5", "Surya Hassan–Mangaluru Local 5", "Local", "16:30", "17:00", ["2S"], 1.0],
    ["Surya Hassan–Mangaluru Local 6", "Surya Hassan–Mangaluru Local 6", "Local", "19:30", "20:00", ["2S"], 1.0],
  ] },
  // Mysuru–Hassan Local: stops at every station and halt on the way.
  { cc: 57, stops: [["MYS", 0, 0], ["BGLA", 10, 14], ["SGKT", 25, 35], ["KRNR", 38, 53], ["CNKT", 55, 77], ["HLN", 84, 118], ["HAS", 118, 165]], services: [
    ["Surya Mysuru–Hassan Local 1", "Surya Mysuru–Hassan Local 1", "Local", "05:30", "05:45", ["2S"], 1.0],
    ["Surya Mysuru–Hassan Local 2", "Surya Mysuru–Hassan Local 2", "Local", "08:00", "08:15", ["2S"], 1.0],
    ["Surya Mysuru–Hassan Local 3", "Surya Mysuru–Hassan Local 3", "Local", "10:30", "11:00", ["2S"], 1.0],
    ["Surya Mysuru–Hassan Local 4", "Surya Mysuru–Hassan Local 4", "Local", "13:30", "14:00", ["2S"], 1.0],
    ["Surya Mysuru–Hassan Local 5", "Surya Mysuru–Hassan Local 5", "Local", "16:30", "17:00", ["2S"], 1.0],
    ["Surya Mysuru–Hassan Local 6", "Surya Mysuru–Hassan Local 6", "Local", "19:30", "20:00", ["2S"], 1.0],
  ] },
  // Bengaluru–Hassan Local via Kunigal and Channarayapatna (the Bengaluru–Karwar line via Kunigal).
  { cc: 58, stops: [["SBC", 0, 0], ["YPR", 6, 8], ["NMGA", 30, 42], ["SLRU", 50, 70], ["KNGL", 73, 102], ["YDR", 95, 133], ["SBGL", 130, 182], ["CNPT", 147, 206], ["SNGM", 165, 231], ["HAS", 183, 256]], services: [
    ["Surya Bengaluru–Hassan Local 1", "Surya Bengaluru–Hassan Local 1", "Local", "05:30", "05:45", ["2S"], 1.0],
    ["Surya Bengaluru–Hassan Local 2", "Surya Bengaluru–Hassan Local 2", "Local", "08:00", "08:15", ["2S"], 1.0],
    ["Surya Bengaluru–Hassan Local 3", "Surya Bengaluru–Hassan Local 3", "Local", "10:30", "11:00", ["2S"], 1.0],
    ["Surya Bengaluru–Hassan Local 4", "Surya Bengaluru–Hassan Local 4", "Local", "13:30", "14:00", ["2S"], 1.0],
    ["Surya Bengaluru–Hassan Local 5", "Surya Bengaluru–Hassan Local 5", "Local", "16:30", "17:00", ["2S"], 1.0],
    ["Surya Bengaluru–Hassan Local 6", "Surya Bengaluru–Hassan Local 6", "Local", "19:30", "20:00", ["2S"], 1.0],
  ] },
  // Sakleshpur–Mangaluru Local down the Shiradi ghat by the Mangaluru line (not by Subrahmanya Road): stops at
  // every station and halt on the way.
  { cc: 59, stops: [["HAS", 0, 0], ["SKLR", 42, 59], ["SRGH", 67, 98], ["GNDY", 88, 130], ["UPNG", 134, 182], ["MAJN", 176, 232]], services: [
    ["Surya Shiradi Ghat Local 1", "Surya Shiradi Ghat Local 1", "Local", "06:00", "06:15", ["2S"], 1.0],
    ["Surya Shiradi Ghat Local 2", "Surya Shiradi Ghat Local 2", "Local", "11:30", "12:00", ["2S"], 1.0],
    ["Surya Shiradi Ghat Local 3", "Surya Shiradi Ghat Local 3", "Local", "17:30", "18:00", ["2S"], 1.0],
  ] },
];

const ALL_CORRIDORS = [...BASE_CORRIDORS, ...LINK_CORRIDORS, ...LOCAL_CORRIDORS];

/**
 * Featured trains: Surya's own flagship services, with their own numbers and stops, timed at Surya line speed
 * (175+ km/h, slower on a ghat) plus 5–10 minutes of margin per section. Planned first on the line, so other
 * trains give way to them. In service already (no first-day restriction).
 */
interface FeaturedSpec {
  number: string;
  name: string;
  type: string;
  start: string;
  classes: TrainClass[];
  /** Station code and km from the origin, in running order. */
  stops: [code: string, km: number][];
  /** Default: a featured train already in service. */
  featured?: boolean;
  routeId?: string;
  serviceStartDate?: string | null;
}

/** First day of the OneTime Superfast and of the Kengeri – Mysuru and Bengaluru – Mangaluru trains below. */
export const MYSURU_MANGALURU_DATE = "2026-12-24";

/** Surya NS SuperFast Express: Kengeri – Yesvantpur – Kunigal – … – Subrahmanya Road – … – Karwar. */
const NS_SUPERFAST_KM: [string, number][] = [
  ["KGI", 0], ["YPR", 17], ["KNGL", 84], ["CNPT", 158], ["HAS", 191], ["SKLR", 233], ["SBHR", 343], ["PUT", 386],
  ["BANT", 410], ["SL", 448], ["MULK", 460], ["UD", 506], ["BKJ", 529], ["KUDA", 551], ["BYNR", 598], ["BTJL", 620], ["MRDW", 641],
  ["HNA", 677], ["KT", 697], ["GOK", 723], ["ANKL", 734], ["KAWR", 774],
];
/** Surya OneTime Mysuru Superfast Express: once a day each way, the fewest stops on the Mysuru line. */
const ONETIME_MYSURU_KM: [string, number][] = [["SBC", 0], ["KGI", 12], ["CPT", 55], ["MYA", 92], ["MYS", 137]];
const reverseKm = (stops: [string, number][]): [string, number][] => {
  const total = stops[stops.length - 1]![1];
  return [...stops].reverse().map(([c, k]) => [c, Math.round((total - k) * 10) / 10]);
};

export const FEATURED_TRAINS: FeaturedSpec[] = [
  { number: "592006", name: "Surya NS SuperFast Express", type: "Superfast", start: "18:40", classes: ["1A", "2A", "3A", "3E", "SL", "2S"], stops: NS_SUPERFAST_KM },
  { number: "592005", name: "Surya NS SuperFast Express", type: "Superfast", start: "18:20", classes: ["1A", "2A", "3A", "3E", "SL", "2S"], stops: reverseKm(NS_SUPERFAST_KM) },
  { number: "142002", name: "Surya OneTime Mysuru Superfast Express", type: "Superfast", start: "07:30", classes: ["EC", "CC", "2S"], stops: ONETIME_MYSURU_KM, serviceStartDate: MYSURU_MANGALURU_DATE },
  { number: "142003", name: "Surya OneTime Mysuru Superfast Express", type: "Superfast", start: "18:30", classes: ["EC", "CC", "2S"], stops: reverseKm(ONETIME_MYSURU_KM), serviceStartDate: MYSURU_MANGALURU_DATE },
];

function buildFeaturedTrain(f: FeaturedSpec): Train {
  // Minutes from the origin's departure to each station's departure (at line speed, plus margin and the halt).
  let t = 0;
  const specs: StopSpec[] = f.stops.map(([code, km], i) => {
    if (i > 0) {
      const [prev, prevKm] = f.stops[i - 1]!;
      const run = Math.ceil(timetableRunMs(km - prevKm, isGhatSection(prev, code)) / 60_000) + retimeMargin(f.number, code);
      t += run + (i === f.stops.length - 1 ? 0 : haltMinutes(code));
    }
    return [code, km, t];
  });
  const stops = buildStops(f.start, specs);
  return {
    id: `st-${f.number}`,
    number: f.number,
    name: f.name,
    type: f.type,
    stops,
    stationCodes: stops.map((x) => x.code),
    runningDays: DAILY,
    classes: classConfig(f.classes, stops[stops.length - 1]!.distanceKm),
    active: true,
    isDemo: false,
    provider: "surya",
    routeId: f.routeId ?? `st-route-featured-${f.number}`,
    serviceStartDate: f.serviceStartDate ?? null,
    featured: f.featured ?? true,
  };
}

// ───────────────────────── Timetable from 22 Dec 2026 ─────────────────────────

/**
 * From this start date Surya runs a leaner timetable: 2 trains each way on each route (one by day, one by night),
 * 5 each way between KSR Bengaluru and Karwar (2 morning, 3 night), 5 between Kengeri and Karwar (the NS
 * SuperFast and 4 Kengeri trains), and an hourly train on the busiest routes. Runs starting before this date
 * are untouched; the trains left out run for the last time on the day before.
 */
export const TIMETABLE_CHANGE_DATE = "2026-12-22";
const LAST_DAY_BEFORE_CHANGE = "2026-12-21";

/** KSR Bengaluru ↔ Karwar: the 5 trains each way kept (2 morning, 3 night). */
const KARWAR_KEEP = new Set([
  // KSR Bengaluru → Karwar: 07:10, 09:00 | 18:50, 21:30, 22:15
  "92603", "93703", "92611", "92605", "93701",
  // Karwar → KSR Bengaluru: 06:40, 08:00 | 18:50, 21:15, 21:40
  "92604", "93704", "92614", "93702", "92612",
]);
const isKsrKarwar = (t: Train) => {
  const a = t.stops[0]!.code;
  const b = t.stops[t.stops.length - 1]!.code;
  return (a === "SBC" && b === "KAWR") || (a === "KAWR" && b === "SBC");
};

/** Kengeri ↔ Karwar by Mysuru, Hassan and Subrahmanya Road (with the NS SuperFast, 5 each way). */
const KENGERI_KARWAR_KM: [string, number][] = [
  ["KGI", 0], ["MYA", 81], ["MYS", 126], ["KRNR", 164], ["HLN", 210], ["HAS", 244], ["SKLR", 286], ["SBHR", 396], ["PUT", 439],
  ["BANT", 463], ["SL", 501], ["MULK", 513], ["UD", 559], ["BKJ", 582], ["KUDA", 604], ["BYNR", 651], ["BTJL", 673], ["MRDW", 694],
  ["HNA", 730], ["KT", 750], ["GOK", 776], ["ANKL", 787], ["KAWR", 827],
];
const KENGERI_TRAINS: [number: string, name: string, type: string, start: string, classes: TrainClass[], dir: 0 | 1][] = [
  ["93811", "Surya Hemavathi Kengeri Superfast", "Superfast", "06:00", ["CC", "2A", "3A", "SL", "2S"], 0],
  ["93812", "Surya Hemavathi Kengeri Superfast", "Superfast", "06:30", ["CC", "2A", "3A", "SL", "2S"], 1],
  ["93813", "Surya Kaveri Kengeri Express", "Express", "08:30", ["CC", "2A", "3A", "SL", "2S"], 0],
  ["93814", "Surya Kaveri Kengeri Express", "Express", "08:45", ["CC", "2A", "3A", "SL", "2S"], 1],
  ["93815", "Surya Kollur Kengeri Mail", "Mail", "20:30", ["1A", "2A", "3A", "SL", "2S"], 0],
  ["93816", "Surya Kollur Kengeri Mail", "Mail", "19:45", ["1A", "2A", "3A", "SL", "2S"], 1],
  ["93817", "Surya Konkan Kengeri Night Express", "Night Express", "22:45", ["1A", "2A", "3A", "SL", "2S"], 0],
  ["93818", "Surya Konkan Kengeri Night Express", "Night Express", "22:30", ["1A", "2A", "3A", "SL", "2S"], 1],
];

/** Bengaluru ↔ Mysuru, the stops of its Express trains. The Kengeri trains have the same ones from Kengeri on. */
const MYSURU_KM: [string, number][] = [["SBC", 0], ["KGI", 12], ["BID", 29], ["RMGM", 43], ["CPT", 55], ["MAD", 73], ["MYA", 92], ["PANP", 111], ["MYS", 137]];
const KENGERI_MYSURU_KM = MYSURU_KM.slice(1).map(([c, k]): [string, number] => [c, k - 12]);
/** Kengeri ↔ Mysuru: 4 Express trains each way, half an hour after the hourly trains. */
const KENGERI_MYSURU_STARTS = ["06:30", "10:30", "14:30", "18:30"];

/** KSR Bengaluru ↔ Mangaluru by Hassan and the Shiradi ghat: a day and a night train each way to each of its two stations. */
const MANGALURU_JN_KM: [string, number][] = [["SBC", 0], ["YPR", 6], ["KNGL", 73], ["CNPT", 147], ["HAS", 183], ["SKLR", 225], ["MAJN", 336]];
const MANGALURU_CENTRAL_KM: [string, number][] = [...MANGALURU_JN_KM, ["MAQ", 341]];
const MANGALURU_TRAINS: [number: string, name: string, type: string, start: string, classes: TrainClass[], stops: [string, number][], dir: 0 | 1][] = [
  ["90921", "Surya Mangaluru Junction Express", "Express", "06:20", ["EC", "CC", "2S"], MANGALURU_JN_KM, 0],
  ["90922", "Surya Mangaluru Junction Express", "Express", "14:15", ["EC", "CC", "2S"], MANGALURU_JN_KM, 1],
  ["90923", "Surya Mangaluru Junction Night Express", "Night Express", "23:45", ["1A", "2A", "3A", "SL", "2S"], MANGALURU_JN_KM, 0],
  ["90924", "Surya Mangaluru Junction Night Express", "Night Express", "23:30", ["1A", "2A", "3A", "SL", "2S"], MANGALURU_JN_KM, 1],
  ["90925", "Surya Mangaluru Central Express", "Express", "13:20", ["EC", "CC", "2S"], MANGALURU_CENTRAL_KM, 0],
  ["90926", "Surya Mangaluru Central Express", "Express", "06:45", ["EC", "CC", "2S"], MANGALURU_CENTRAL_KM, 1],
  ["90927", "Surya Mangaluru Central Night Express", "Night Express", "22:45", ["1A", "2A", "3A", "SL", "2S"], MANGALURU_CENTRAL_KM, 0],
  ["90928", "Surya Mangaluru Central Night Express", "Night Express", "22:20", ["1A", "2A", "3A", "SL", "2S"], MANGALURU_CENTRAL_KM, 1],
];

/** The busiest routes: a train every hour, 05:00 to 22:00, each way. */
const HOURLY_ROUTES: [label: string, stops: [string, number][], classes: TrainClass[]][] = [
  ["Bengaluru–Mysuru", MYSURU_KM, ["CC", "2S"]],
  ["Bengaluru–Shivamogga", [["SBC", 0], ["TK", 70], ["ASK", 165], ["SMET", 275]], ["CC", "EC", "2S"]],
  ["Bengaluru–Chennai", [["SBC", 0], ["KJM", 12], ["BWT", 70], ["JTJ", 145], ["KPD", 220], ["AJJ", 290], ["MAS", 362]], ["CC", "EC", "2S"]],
  ["Mumbai–Pune", [["CSMT", 0], ["DR", 9], ["TNA", 34], ["KYN", 54], ["LNL", 128], ["SVJR", 189], ["PUNE", 192]], ["CC", "EC", "2S"]],
  ["Delhi–Agra", [["NDLS", 0], ["MTJ", 141], ["AGC", 195]], ["CC", "EC", "2S"]],
  ["Delhi–Chandigarh", [["NDLS", 0], ["PNP", 103], ["UMB", 231], ["CDG", 276]], ["CC", "EC", "2S"]],
];
const HOURS = Array.from({ length: 18 }, (_, i) => `${String(5 + i).padStart(2, "0")}:00`);

function newTimetableTrains(): FeaturedSpec[] {
  const out: FeaturedSpec[] = [];
  for (const [number, name, type, start, classes, dir] of KENGERI_TRAINS)
    out.push({ number, name, type, start, classes, stops: dir === 0 ? KENGERI_KARWAR_KM : reverseKm(KENGERI_KARWAR_KM), featured: false, routeId: "st-route-train-kengeri-karwar", serviceStartDate: TIMETABLE_CHANGE_DATE });
  HOURLY_ROUTES.forEach(([label, stops, classes], r) => {
    const [a, b] = label.split("–");
    HOURS.forEach((h, k) => {
      for (const dir of [0, 1] as const) {
        out.push({
          number: String(96000 + r * 100 + k * 2 + 1 + dir),
          name: `Surya ${a}–${b} Hourly ${h}`,
          type: stops === MYSURU_KM ? "Express" : "Intercity",
          start: h,
          classes,
          stops: dir === 0 ? stops : reverseKm(stops),
          featured: false,
          routeId: `st-route-hourly-${r}`,
          serviceStartDate: TIMETABLE_CHANGE_DATE,
        });
      }
    });
  });
  KENGERI_MYSURU_STARTS.forEach((start, k) => {
    for (const dir of [0, 1] as const)
      out.push({ number: String(93821 + k * 2 + dir), name: `Surya Kengeri–Mysuru Express ${start}`, type: "Express", start, classes: ["CC", "2S"], stops: dir === 0 ? KENGERI_MYSURU_KM : reverseKm(KENGERI_MYSURU_KM), featured: false, routeId: "st-route-train-kengeri-mysuru", serviceStartDate: MYSURU_MANGALURU_DATE });
  });
  for (const [number, name, type, start, classes, stops, dir] of MANGALURU_TRAINS)
    out.push({ number, name, type, start, classes, stops: dir === 0 ? stops : reverseKm(stops), featured: false, routeId: `st-route-train-bengaluru-${stops === MANGALURU_JN_KM ? "majn" : "maq"}`, serviceStartDate: MYSURU_MANGALURU_DATE });
  return out;
}

/**
 * Every train has a partner that runs the same route the other way: 96105 goes out and 96106 comes back. The odd
 * number is the first of the pair, except for the OneTime Superfast (142002 and 142003).
 */
export function partnerNumber(number: string): string {
  if (number === "142002" || number === "142003") return number === "142002" ? "142003" : "142002";
  return String(Number(number) + (Number(number) % 2 ? 1 : -1));
}

const minutesOf = (time: string) => timeToMinutes(time);
/** How far a departure is from a good time for its kind of train (minutes on the clock face). */
const clockGap = (time: string, target: string) => {
  const d = Math.abs(minutesOf(time) - minutesOf(target));
  return Math.min(d, 1440 - d);
};
const isDayDeparture = (time: string) => minutesOf(time) >= 5 * 60 && minutesOf(time) < 17 * 60;

/**
 * The trains that keep running from TIMETABLE_CHANGE_DATE. On each route and direction: the day train leaving
 * nearest 08:00 and the night train nearest 21:00 (or the next best when a route has only day or only night
 * trains), and the partner of each of them. Local trains, featured trains and routes with a single train keep all
 * their trains.
 */
function keptFromChange(trains: Train[]): Set<string> {
  const keep = new Set<string>();
  const groups = new Map<string, Train[]>();
  for (const t of trains) {
    if (t.type === "Local" || t.featured) {
      keep.add(t.id);
      continue;
    }
    if (isKsrKarwar(t)) {
      if (KARWAR_KEEP.has(t.number)) keep.add(t.id);
      continue;
    }
    const key = `${t.routeId}|${t.stops[0]!.code}`;
    const g = groups.get(key);
    if (g) g.push(t);
    else groups.set(key, [t]);
  }
  for (const g of groups.values()) {
    if (g.length <= 2) {
      for (const t of g) keep.add(t.id);
      continue;
    }
    const dep = (t: Train) => t.stops[0]!.departure!;
    const byGap = (target: string) => (x: Train, y: Train) => clockGap(dep(x), target) - clockGap(dep(y), target) || x.number.localeCompare(y.number);
    const day = g.filter((t) => isDayDeparture(dep(t))).sort(byGap("08:00"));
    const night = g.filter((t) => !isDayDeparture(dep(t))).sort(byGap("21:00"));
    const picks = [day[0], night[0]].filter((t): t is Train => !!t);
    const rest = [...day.slice(1), ...night.slice(1)];
    while (picks.length < 2 && rest.length) picks.push(rest.shift()!);
    for (const t of picks) keep.add(t.id);
  }
  // A train never runs without the one that comes back.
  for (const t of trains) if (keep.has(`st-${partnerNumber(t.number)}`)) keep.add(t.id);
  return keep;
}

const haltsCache = new Map<string, { code: string; fraction: number }[]>();
/** The Mangaluru line down the Shiradi ghat: stations and halts with km from Hassan (Sakleshpur – Mangaluru Jn 134 km). */
const MANGALURU_LINE: [string, number][] = [
  ["HAS", 0],
  ["SKLR", 42],
  ["SRGH", 66.6],
  ["GNDY", 88],
  ["UPNG", 134],
  ["MAJN", 176],
  ["MAQ", 192],
  ["UD", 236],
];

/**
 * The halts (substations) a train runs through between two of its consecutive stops a → b, in running order,
 * each with where it lies on that stretch (0 at a, 1 at b). Empty when the stretch has none, and always empty
 * for a Local train, which stops at every halt.
 */
export function haltsBetween(a: string, b: string): { code: string; fraction: number }[] {
  const key = `${a}>${b}`;
  let out = haltsCache.get(key);
  if (out) return out;
  // Worked out along the real track for every stretch of today's trains.
  const [x, y] = a < b ? [a, b] : [b, a];
  const mapped = (PASSING_HALTS as unknown as Record<string, [string, number][]>)[`${x}>${y}`];
  if (mapped) {
    out = mapped.map(([code, f]) => ({ code, fraction: a < b ? f : Math.round((1 - f) * 1e4) / 1e4 }));
    if (a > b) out.reverse();
    haltsCache.set(key, out);
    return out;
  }
  const found = new Map<string, number>();
  // A train going straight from the plateau to the coast runs the Mangaluru line, with its own halts (the Local
  // line, with Donigal, Kodimbala and Farangipete, goes by Subrahmanya Road).
  const ma = MANGALURU_LINE.find((x) => x[0] === a);
  const mb = MANGALURU_LINE.find((x) => x[0] === b);
  const plateau = (c: string) => c === "HAS" || c === "SKLR";
  const coast = (c: string) => c === "MAJN" || c === "MAQ" || c === "UD";
  if (ma && mb && ((plateau(a) && coast(b)) || (coast(a) && plateau(b)))) {
    for (const [c, k] of MANGALURU_LINE) {
      if (getStation(c)?.halt && k > Math.min(ma[1], mb[1]) && k < Math.max(ma[1], mb[1])) found.set(c, (k - ma[1]) / (mb[1] - ma[1]));
    }
    out = [...found].map(([code, fraction]) => ({ code, fraction })).sort((x, y) => x.fraction - y.fraction);
    haltsCache.set(key, out);
    return out;
  }
  for (const c of LOCAL_CORRIDORS) {
    const i = c.stops.findIndex((s) => s[0] === a);
    const j = c.stops.findIndex((s) => s[0] === b);
    if (i < 0 || j < 0 || i === j) continue;
    const ka = c.stops[i]![1];
    const kb = c.stops[j]![1];
    for (const s of c.stops.slice(Math.min(i, j) + 1, Math.max(i, j))) {
      if (getStation(s[0])?.halt || getStation(s[0])?.minor) found.set(s[0], (s[1] - ka) / (kb - ka));
    }
  }
  out = [...found].map(([code, fraction]) => ({ code, fraction })).sort((x, y) => x.fraction - y.fraction);
  haltsCache.set(key, out);
  return out;
}

/** Main corridors use 9CCxx; branch lines (cc ≥ 100) use 8xxx1–8xxx0 and link lines (cc ≥ 2000) 7xxx1–7xxx0, ten numbers per line. */
const trainNumber = (cc: number, s: number, dir: 0 | 1) =>
  String(
    cc >= LINK_CC_BASE ? 70000 + (cc - LINK_CC_BASE) * 10 + s * 2 + 1 + dir : cc >= 100 ? 80000 + (cc - 100) * 10 + s * 2 + 1 + dir : 90000 + cc * 100 + s * 2 + 1 + dir,
  );

/**
 * Applies a service's pace and the Surya speed factor to a corridor's conventional running times, rounded to
 * 5 minutes. Consecutive stops stay at least 8 minutes apart so every halt fits in either direction.
 */
const paced = (specs: StopSpec[], pace: number): StopSpec[] => {
  let prev = 0;
  return specs.map(([c, d, m], i) => {
    let t = Math.round((m * pace * SURYA_SPEED_FACTOR) / 5) * 5;
    if (i > 0) t = Math.max(t, prev + MAJOR_HALT_MIN + 3);
    prev = t;
    return [c, d, t] as StopSpec;
  });
};

/** Minutes a Surya Local takes from one stop to the next: line speed for a short hop, about 75 km/h on longer ones. */
const localRunMin = (a: string, b: string, km: number) => Math.max(Math.ceil(timetableRunMs(km, isGhatSection(a, b)) / 60_000) + 5, Math.ceil((km / 75) * 60));

/**
 * Surya Local trains on the lines with substations at real railway stations (localLines.json, from
 * scripts/pick-substations.mjs; distances along the track): one each way a day, numbers 60001 up.
 */
function buildSubstationLocals(serviceStartDate: string | null): Train[] {
  const names = new Map<string, number>();
  return (LOCAL_LINES as unknown as [string, number][][]).flatMap((line, n) => {
    const [a, b] = [line[0]![0], line[line.length - 1]![0]].map((c) => getStation(c)?.city ?? c);
    const title = a === b ? `Surya ${a} Local` : `Surya ${a}–${b} Local`;
    const nth = (names.get(title) ?? 0) + 1;
    names.set(title, nth);
    return ([0, 1] as const).map((dir) => {
      const way = dir === 0 ? line : reverseKm(line);
      const start = minutesToTime((dir === 0 ? 6 * 60 : 15 * 60 + 30) + (n % 8) * 15);
      let t = 0;
      const specs = way.map(([code, km], i): StopSpec => {
        // A stop's minutes are to its departure; the last one's to its arrival.
        if (i > 0) t += localRunMin(way[i - 1]![0], code, km - way[i - 1]![1]) + (i === way.length - 1 ? 0 : haltMinutes(code));
        return [code, Math.round(km), t];
      });
      const stops = buildStops(start, specs);
      const number = String(60000 + n * 2 + 1 + dir);
      return {
        id: `st-${number}`,
        number,
        name: nth === 1 ? title : `${title} ${nth}`,
        type: "Local",
        stops,
        stationCodes: stops.map((x) => x.code),
        runningDays: DAILY,
        classes: classConfig(["2S"], stops[stops.length - 1]!.distanceKm),
        active: true,
        isDemo: false,
        provider: "surya",
        routeId: `st-route-local-${n + 1}`,
        serviceStartDate,
      };
    });
  });
}

/** Demo train numbers: 9CC01, 9CC03… outbound and 9CC02, 9CC04… on the return. */
export function buildDemoTrains(serviceStartDate: string | null = null): Train[] {
  const trains: Train[] = [];
  for (const corridor of ALL_CORRIDORS) {
    corridor.services.forEach(([name, _returnName, type, start, returnStart, classes, pace], s) => {
      const out = paced(corridor.stops, pace);
      for (const dir of [0, 1] as const) {
        const number = trainNumber(corridor.cc, s, dir);
        const stops = buildStops(dir === 0 ? start : returnStart, dir === 0 ? out : reverseSpecs(out));
        trains.push({
          id: `st-${number}`,
          number,
          name,
          type,
          stops,
          stationCodes: stops.map((x) => x.code),
          runningDays: DAILY,
          classes: classConfig(classes, stops[stops.length - 1].distanceKm),
          active: true,
          isDemo: false,
          provider: "surya",
          routeId: `st-route-train-${corridor.cc}`,
          serviceStartDate,
        });
      }
    });
  }
  for (const f of FEATURED_TRAINS) trains.push(buildFeaturedTrain(f));
  trains.push(...buildSubstationLocals(serviceStartDate));
  // The leaner timetable: trains left out run until the day before the change; new trains start on it.
  const keep = keptFromChange(trains);
  for (const t of trains) if (!keep.has(t.id)) t.serviceEndDate = LAST_DAY_BEFORE_CHANGE;
  const changeStart = serviceStartDate && serviceStartDate > TIMETABLE_CHANGE_DATE ? serviceStartDate : TIMETABLE_CHANGE_DATE;
  for (const f of newTimetableTrains()) trains.push(buildFeaturedTrain({ ...f, serviceStartDate: f.serviceStartDate! > changeStart ? f.serviceStartDate : changeStart }));
  return trains;
}

// ───────────────────────── Buses ─────────────────────────

/** Every bus is operated by Surya Travels; the divisions are service lines, not separate companies. */
export const DEMO_OPERATORS = [
  { id: "st-op-premium", name: "Surya Travels Premium", isDemo: false },
  { id: "st-op-sleeper", name: "Surya Travels Sleeper Line", isDemo: false },
  { id: "st-op-express", name: "Surya Travels Express", isDemo: false },
  { id: "st-op-citylink", name: "Surya Travels CityLink", isDemo: false },
  { id: "st-op-coastal", name: "Surya Travels Coastal", isDemo: false },
];

interface BusVariant {
  acType: BusAcType;
  seatType: BusSeatType;
  layoutKey: string;
  perHour: { seater?: number; sleeper?: number; upper?: number };
  amenities: string[];
  suffix: string;
}

const VARIANTS: BusVariant[] = [
  { acType: "AC", seatType: "SLEEPER", layoutKey: "2x1-sleeper-36", perHour: { sleeper: 175, upper: 160 }, amenities: ["WiFi", "Charging point", "Blanket", "Water bottle", "Reading light", "CCTV"], suffix: "AC Sleeper (2+1)" },
  { acType: "AC", seatType: "SEATER", layoutKey: "2x2-seater-45", perHour: { seater: 115 }, amenities: ["Charging point", "Water bottle", "CCTV"], suffix: "AC Seater (2+2)" },
  { acType: "NON_AC", seatType: "SEATER_SLEEPER", layoutKey: "2x1-seater-sleeper-48", perHour: { seater: 80, upper: 120 }, amenities: ["Charging point", "Reading light"], suffix: "Non-AC Seater / Sleeper (2+1)" },
  { acType: "AC", seatType: "SEMI_SLEEPER", layoutKey: "2x2-semi-sleeper-36", perHour: { seater: 130 }, amenities: ["Charging point", "Water bottle", "Blanket", "Movie"], suffix: "AC Semi-sleeper (2+2)" },
  { acType: "NON_AC", seatType: "SLEEPER", layoutKey: "2x1-sleeper-36", perHour: { sleeper: 130, upper: 120 }, amenities: ["Reading light", "Charging point"], suffix: "Non-AC Sleeper (2+1)" },
];

interface BusRouteSpec {
  from: string;
  to: string;
  durationMin: number;
  busy?: boolean;
}

/**
 * Route length class used to pick departure slots and bus types, from the original timetable. Kept as it was so
 * every bus keeps its departure time and id (and the tickets booked on it) when the stop times change.
 */
const SLOT_MINUTES: Record<string, number> = {
  "bengaluru-mysuru": 200, "bengaluru-chennai": 380, "bengaluru-hyderabad": 620, "bengaluru-mangaluru": 480, "bengaluru-kochi": 600,
  "bengaluru-hubballi": 450, "bengaluru-coimbatore": 420, "bengaluru-panaji": 660, "bengaluru-tirupati": 300, "mumbai-pune": 210,
  "hyderabad-vijayawada": 300, "chennai-coimbatore": 480, "delhi-jaipur": 330, "delhi-manali": 750, "delhi-agra": 240,
};

const BUSY_BUS_ROUTES = new Set(["bengaluru-mysuru", "bengaluru-chennai", "bengaluru-hyderabad", "bengaluru-mangaluru", "mumbai-pune", "hyderabad-vijayawada", "delhi-jaipur"]);

/** Ghat roads and hill stretches, where buses climb slowly: [town before, town after] by city id. */
const BUS_GHATS = new Set(["sakleshpur>uppinangady", "uppinangady>sakleshpur", "panvel>lonavala", "lonavala>panvel", "mandi>kullu", "kullu>mandi", "sundernagar>mandi", "mandi>sundernagar", "kullu>manali", "manali>kullu", "belagavi>panaji", "panaji>belagavi", "yellapur>ankola", "ankola>yellapur", "sirsi>kumta", "kumta>sirsi", "kushalnagar>madikeri", "madikeri>kushalnagar"]);

/** The mapped road of a corridor, one stretch per pair of bus stands, if it matches the corridor's stops. */
export function busRoad(c: BusCorridor): { km: number; pts: [number, number][] }[] | null {
  const legs = (BUS_ROADS as unknown as Record<string, { km: number; pts: [number, number][] }[]>)[`${c.from}-${c.to}`];
  return legs && legs.length === c.start.length + c.via.length + c.end.length - 1 ? legs : null;
}

/** What is on each stretch of a corridor's road (signals, bumps, tolls, crossings, bends): [share of the stretch, kind]. */
export function busRoadMarks(c: BusCorridor): [number, RoadMarkKind][][] {
  const legs = (BUS_ROAD_MARKS as unknown as Record<string, [number, RoadMarkKind][][]>)[`${c.from}-${c.to}`];
  return legs && legs.length === (busRoad(c)?.length ?? -1) ? legs : [];
}

/** Average road speed between two points (km/h), halts excluded. */
function busLegSpeed(a: { cityId: string; kind: string }, b: { cityId: string; kind: string }, km: number): number {
  if (a.cityId === b.cityId) return 28; // city traffic between pick-up points
  if (BUS_GHATS.has(`${a.cityId}>${b.cityId}`)) return 34;
  if (a.kind === "BOARDING" || b.kind === "DROPPING") return km > 40 ? 62 : 42; // getting out of / into the city
  return km > 60 ? 72 : 62;
}

/**
 * One direction of a bus corridor with every point's time: boarding points in the start city (the bus leaves the first
 * at `dep`), a stop at each town on the way (5 min, or a 20-min meal break near the middle of long routes), and the
 * dropping points at the end.
 */
export function busTimetable(corridor: BusCorridor, reversed: boolean, depMin: number) {
  type P = { name: string; km: number; lat: number; lng: number; cityId: string; kind: "BOARDING" | "STOP" | "DROPPING" };
  const fwd: P[] = [
    ...corridor.start.map(([name, km, lat, lng]) => ({ name, km, lat, lng, cityId: corridor.from, kind: "BOARDING" as const })),
    ...corridor.via.map(([cityId, name, km, lat, lng]) => ({ name, km, lat, lng, cityId, kind: "STOP" as const })),
    ...corridor.end.map(([name, km, lat, lng]) => ({ name, km, lat, lng, cityId: corridor.to, kind: "DROPPING" as const })),
  ];
  // Real road distances between the bus stands, where the road has been mapped.
  const road = busRoad(corridor);
  if (road) {
    let km = 0;
    fwd.forEach((p, i) => {
      if (i > 0) km += road[i - 1]!.km;
      p.km = Math.round(km * 10) / 10;
    });
  }
  const total = fwd[fwd.length - 1]!.km;
  // The return run calls at the destination's points first (in the opposite order) and ends at the origin's.
  const pts: P[] = reversed
    ? fwd.reverse().map((p) => ({ ...p, km: total - p.km, kind: p.kind === "BOARDING" ? "DROPPING" : p.kind === "DROPPING" ? "BOARDING" : "STOP" }))
    : fwd;
  const via = pts.filter((p) => p.kind === "STOP");
  const meal = total >= 300 && via.length ? via.reduce((best, p) => (Math.abs(p.km - total / 2) < Math.abs(best.km - total / 2) ? p : best)) : null;
  let t = depMin;
  const out: (BusPoint & { kind: P["kind"] })[] = [];
  let bi = 0, vi = 0, di = 0;
  pts.forEach((p, i) => {
    if (i > 0) {
      const prev = pts[i - 1]!;
      const km = Math.max(0.5, p.km - prev.km);
      t += Math.max(4, Math.round((km / busLegSpeed(prev, p, km)) * 60));
    }
    const haltMin = p.kind === "STOP" ? (p === meal ? 20 : 5) : p.kind === "BOARDING" && i > 0 ? 3 : 0;
    t += haltMin; // a point's time is when the bus leaves it (boarding and on the way) or arrives (dropping)
    const id = p.kind === "BOARDING" ? `B${++bi}` : p.kind === "DROPPING" ? `D${++di}` : `V${++vi}`;
    out.push({ id, name: p.name, time: minutesToTime(t), dayOffset: Math.floor(t / 1440), cityId: p.cityId, km: Math.round(p.km * 10) / 10, lat: p.lat, lng: p.lng, ...(haltMin ? { haltMin } : {}), kind: p.kind });
  });
  const strip = ({ kind: _k, ...rest }: (typeof out)[number]) => rest;
  return {
    boardingPoints: out.filter((p) => p.kind === "BOARDING").map(strip),
    via: out.filter((p) => p.kind === "STOP").map(strip),
    droppingPoints: out.filter((p) => p.kind === "DROPPING").map(strip),
    durationMin: t - depMin,
    distanceKm: total,
  };
}

const BUS_ROUTES: (BusRouteSpec & { corridor: BusCorridor })[] = BUS_CORRIDORS.map((c) => ({
  from: c.from,
  to: c.to,
  durationMin: busTimetable(c, false, 0).durationMin,
  busy: BUSY_BUS_ROUTES.has(`${c.from}-${c.to}`),
  corridor: c,
}));

/** Departure slots: short routes run through the day, long routes mostly overnight. */
const BUS_SLOTS_SHORT = ["05:30", "06:45", "08:15", "10:00", "12:30", "14:45", "16:30", "18:15", "21:00", "23:30"];
const BUS_SLOTS_LONG = ["06:00", "08:30", "13:00", "18:30", "19:30", "20:30", "21:15", "22:00", "22:45", "23:30"];
const BUS_SLOTS_LONG_5 = ["07:00", "19:00", "20:45", "22:00", "23:15"];
const BUS_SLOTS_SHORT_5 = ["06:30", "09:45", "14:00", "18:30", "22:30"];

function busDepartures(route: BusRouteSpec): [time: string, variant: number, operator: number][] {
  const long = (SLOT_MINUTES[`${route.from}-${route.to}`] ?? route.durationMin) >= 420;
  const slots = route.busy ? (long ? BUS_SLOTS_LONG : BUS_SLOTS_SHORT) : long ? BUS_SLOTS_LONG_5 : BUS_SLOTS_SHORT_5;
  return slots.map((t, i) => {
    const night = timeToMinutes(t) >= 19 * 60 || timeToMinutes(t) < 5 * 60;
    // Overnight long-distance services are mostly sleepers; day services are seaters.
    const variant = long && night ? [0, 4, 2, 0, 3][i % 5] : [1, 3, 1, 2, 3][i % 5];
    const operator = variant === 0 || variant === 4 ? 1 : variant === 3 ? 0 : route.from === "mangaluru" || route.to === "mangaluru" || route.to === "kumta" || route.to === "panaji" ? 4 : long ? 2 : 3;
    return [t, variant, operator];
  });
}

const round10 = (n: number) => Math.round(n / 10) * 10;

export function buildDemoBuses(serviceStartDate: string | null = null): Bus[] {
  const buses: Bus[] = [];
  const usedIds = new Set<string>();
  let fleet = 1;
  for (const route of BUS_ROUTES) {
    for (const dir of [0, 1] as const) {
      const from = dir === 0 ? route.from : route.to;
      const to = dir === 0 ? route.to : route.from;
      busDepartures(route).forEach(([time, vi, oi], idx) => {
        // Return services leave at a shifted time so both directions look different.
        let dep = dir === 0 ? time : minutesToTime(timeToMinutes(time) + (idx % 2 === 0 ? 45 : -30));
        // Keep departures (and therefore ids) unique per direction.
        while (usedIds.has(`st-bus-${from}-${to}-${dep.replace(":", "")}`)) dep = minutesToTime(timeToMinutes(dep) + 15);
        const v = VARIANTS[vi];
        const op = DEMO_OPERATORS[oi];
        const depMin = timeToMinutes(dep);
        const tt = busTimetable(route.corridor, dir === 1, depMin);
        const hours = tt.durationMin / 60;
        const fares: Bus["fares"] = {};
        for (const [k, rate] of Object.entries(v.perHour)) fares[k as keyof Bus["fares"]] = Math.max(199, round10(rate * hours));
        const layoutSeats = getLayout(v.layoutKey)!.seats;
        const id = `st-bus-${from}-${to}-${dep.replace(":", "")}`;
        usedIds.add(id);
        buses.push({
          id,
          operatorId: op.id,
          operatorName: op.name,
          fleetNo: `ST-B${String(fleet++).padStart(4, "0")}`,
          name: `${op.name} ${v.suffix}`,
          acType: v.acType,
          seatType: v.seatType,
          layoutKey: v.layoutKey,
          fromCityId: from,
          toCityId: to,
          routeId: `st-route-bus-${from}-${to}`,
          departureTime: dep,
          durationMin: tt.durationMin,
          boardingPoints: tt.boardingPoints,
          via: tt.via,
          droppingPoints: tt.droppingPoints,
          amenities: v.amenities,
          runningDays: DAILY,
          fares,
          ladiesSeats: [layoutSeats[3].id, layoutSeats[7].id],
          active: true,
          isDemo: false,
          provider: "surya",
          rating: null,
          serviceStartDate,
        });
      });
    }
  }
  return buses;
}

export function buildDemoRoutes() {
  const routes: Record<string, unknown>[] = [];
  for (const c of ALL_CORRIDORS) {
    const s = c.stops;
    routes.push({
      id: `st-route-train-${c.cc}`,
      mode: "train",
      name: `${s[0][0]} – ${s[s.length - 1][0]}`,
      source: s[0][0],
      destination: s[s.length - 1][0],
      stops: s.map((x) => x[0]),
      distanceKm: s[s.length - 1][1],
      durationMin: paced(s, 1)[s.length - 1][2],
      isDemo: false,
      active: true,
    });
  }
  for (const r of BUS_ROUTES) {
    for (const [a, b] of [[r.from, r.to], [r.to, r.from]]) {
      const towns = [r.from, ...r.corridor.via.map((v) => v[0]), r.to];
      routes.push({
        id: `st-route-bus-${a}-${b}`,
        mode: "bus",
        name: `${a} – ${b}`,
        source: a,
        destination: b,
        stops: a === r.from ? towns : towns.reverse(),
        distanceKm: busTimetable(r.corridor, false, 0).distanceKm,
        durationMin: r.durationMin,
        isDemo: false,
        active: true,
      });
    }
  }
  return routes;
}
