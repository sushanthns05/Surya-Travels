import type { Bus, BusPoint } from "./types";
import { addDays, istToEpoch } from "./time";

/**
 * Surya bus routes, like the train corridors: each runs along the highway through the towns it really passes,
 * with its boarding points in the starting city, a stop at every town on the way, and its dropping points at the
 * end. Distances are road kilometres from the first boarding point; positions are the bus stands' coordinates.
 * The return run uses the same road the other way.
 */
export type BusRoutePoint = readonly [name: string, km: number, lat: number, lng: number];
export type BusRouteTown = readonly [cityId: string, name: string, km: number, lat: number, lng: number];

export interface BusCorridor {
  from: string;
  to: string;
  /** Boarding points in the starting city, in the order the bus calls. */
  start: BusRoutePoint[];
  /** Towns on the way: one bus stand each, where passengers board and get off. */
  via: BusRouteTown[];
  /** Dropping points in the destination city, in the order the bus calls. */
  end: BusRoutePoint[];
}

export const BUS_CORRIDORS: BusCorridor[] = [
  {
    from: "bengaluru",
    to: "mysuru",
    start: [["Majestic (Kempegowda Bus Station)", 0, 12.9774, 77.5713], ["Satellite Bus Stand, Mysuru Road", 5, 12.953, 77.543], ["Kengeri TTMC", 14, 12.9077, 77.4826]],
    via: [
      ["bidadi", "Bidadi Bus Stand", 33, 12.7975, 77.3887],
      ["ramanagara", "Ramanagara Bus Stand", 48, 12.7209, 77.2799],
      ["channapatna", "Channapatna Bus Stand", 60, 12.6518, 77.2089],
      ["maddur", "Maddur Bus Stand", 80, 12.5843, 77.0436],
      ["mandya", "Mandya KSRTC Bus Stand", 100, 12.5223, 76.8975],
      ["srirangapatna", "Srirangapatna Bus Stand", 127, 12.4216, 76.6932],
    ],
    end: [["Bannimantap", 137, 12.3297, 76.6527], ["Mysuru Suburban Bus Stand", 141, 12.3088, 76.6551], ["Hunsur Road Circle", 145, 12.3125, 76.6283]],
  },
  {
    from: "bengaluru",
    to: "chennai",
    start: [["Majestic (Kempegowda Bus Station)", 0, 12.9774, 77.5713], ["Madiwala", 9, 12.9226, 77.6174], ["Electronic City", 20, 12.8452, 77.6602]],
    via: [
      ["hosur", "Hosur Bus Stand", 40, 12.7409, 77.8253],
      ["krishnagiri", "Krishnagiri Bus Stand", 92, 12.5266, 78.215],
      ["vaniyambadi", "Vaniyambadi Bus Stand", 145, 12.682, 78.62],
      ["ambur", "Ambur Bus Stand", 162, 12.7904, 78.7166],
      ["vellore", "Vellore New Bus Stand", 212, 12.9165, 79.1325],
      ["ranipet", "Walajapet (Ranipet) Bus Stand", 237, 12.9273, 79.3333],
      ["sriperumbudur", "Sriperumbudur Bus Stand", 305, 12.9675, 79.9419],
    ],
    end: [["Porur", 330, 13.0382, 80.1565], ["Koyambedu (CMBT)", 340, 13.0694, 80.1948]],
  },
  {
    from: "bengaluru",
    to: "hyderabad",
    start: [["Majestic (Kempegowda Bus Station)", 0, 12.9774, 77.5713], ["Hebbal Flyover", 8, 13.0358, 77.597], ["Yelahanka", 17, 13.1007, 77.5963]],
    via: [
      ["devanahalli", "Devanahalli Bus Stand", 38, 13.2473, 77.712],
      ["bagepalli", "Bagepalli Bus Stand", 100, 13.7853, 77.7928],
      ["penukonda", "Penukonda Bus Stand", 140, 14.0828, 77.5953],
      ["anantapur", "Anantapur APSRTC Bus Stand", 210, 14.6819, 77.6006],
      ["gooty", "Gooty Bus Stand", 262, 15.1135, 77.6339],
      ["kurnool", "Kurnool Bus Stand", 355, 15.8281, 78.0373],
      ["jadcherla", "Jadcherla Bus Stand", 470, 16.763, 78.144],
      ["shamshabad", "Shamshabad", 530, 17.2403, 78.4294],
    ],
    end: [["Lakdikapul", 555, 17.404, 78.465], ["Ameerpet", 562, 17.4375, 78.4483], ["Kukatpally", 572, 17.4849, 78.4138]],
  },
  {
    from: "bengaluru",
    to: "mangaluru",
    start: [["Majestic (Kempegowda Bus Station)", 0, 12.9774, 77.5713], ["Yeshwanthpur", 7, 13.0237, 77.5503], ["Nelamangala", 27, 13.0977, 77.3934]],
    via: [
      ["kunigal", "Kunigal Bus Stand", 72, 13.0236, 77.0303],
      ["channarayapatna", "Channarayapatna Bus Stand", 145, 12.9022, 76.3881],
      ["hassan", "Hassan KSRTC Bus Stand", 183, 13.0072, 76.0962],
      ["sakleshpur", "Sakleshpur Bus Stand", 222, 12.9454, 75.7791],
      ["uppinangady", "Uppinangady Bus Stand", 290, 12.8371, 75.2489],
      ["bantwal", "BC Road (Bantwal)", 318, 12.8833, 75.0333],
    ],
    end: [["Pumpwell Circle", 338, 12.8698, 74.8538], ["KSRTC Bus Stand Bejai", 342, 12.8851, 74.8445], ["Hampankatta", 345, 12.8697, 74.843]],
  },
  {
    from: "bengaluru",
    to: "kochi",
    start: [["Majestic (Kempegowda Bus Station)", 0, 12.9774, 77.5713], ["Madiwala", 9, 12.9226, 77.6174], ["Electronic City", 20, 12.8452, 77.6602]],
    via: [
      ["hosur", "Hosur Bus Stand", 40, 12.7409, 77.8253],
      ["krishnagiri", "Krishnagiri Bus Stand", 92, 12.5266, 78.215],
      ["dharmapuri", "Dharmapuri Bus Stand", 140, 12.1277, 78.1579],
      ["salem", "Salem New Bus Stand", 205, 11.6702, 78.14],
      ["perundurai", "Perundurai (Erode Bypass)", 265, 11.2753, 77.5826],
      ["coimbatore", "Coimbatore (L&T Bypass)", 335, 11.0168, 76.9558],
      ["palakkad", "Palakkad KSRTC Bus Stand", 390, 10.7867, 76.6548],
      ["thrissur", "Thrissur KSRTC Bus Stand", 460, 10.5276, 76.2144],
      ["angamaly", "Angamaly KSRTC Bus Stand", 505, 10.196, 76.386],
    ],
    end: [["Edappally", 530, 10.0261, 76.3125], ["Kaloor", 535, 9.9971, 76.2909], ["Vyttila Hub", 542, 9.9675, 76.3207]],
  },
  {
    from: "bengaluru",
    to: "hubballi",
    start: [["Majestic (Kempegowda Bus Station)", 0, 12.9774, 77.5713], ["Yeshwanthpur", 7, 13.0237, 77.5503], ["Nelamangala", 27, 13.0977, 77.3934]],
    via: [
      ["tumakuru", "Tumakuru KSRTC Bus Stand", 70, 13.3379, 77.1173],
      ["sira", "Sira Bus Stand", 120, 13.7414, 76.9047],
      ["chitradurga", "Chitradurga KSRTC Bus Stand", 200, 14.2251, 76.398],
      ["davangere", "Davangere KSRTC Bus Stand", 262, 14.4644, 75.9218],
      ["ranebennur", "Ranebennur Bus Stand", 300, 14.6113, 75.6383],
      ["haveri", "Haveri Bus Stand", 335, 14.7937, 75.404],
    ],
    end: [["Hosur Bus Terminal, Hubballi", 405, 15.349, 75.142], ["Gokul Road", 410, 15.36, 75.106], ["Unkal Cross", 414, 15.38, 75.12]],
  },
  {
    from: "bengaluru",
    to: "coimbatore",
    start: [["Majestic (Kempegowda Bus Station)", 0, 12.9774, 77.5713], ["Madiwala", 9, 12.9226, 77.6174], ["Electronic City", 20, 12.8452, 77.6602]],
    via: [
      ["hosur", "Hosur Bus Stand", 40, 12.7409, 77.8253],
      ["krishnagiri", "Krishnagiri Bus Stand", 92, 12.5266, 78.215],
      ["dharmapuri", "Dharmapuri Bus Stand", 140, 12.1277, 78.1579],
      ["salem", "Salem New Bus Stand", 205, 11.6702, 78.14],
      ["perundurai", "Perundurai (Erode Bypass)", 265, 11.2753, 77.5826],
    ],
    end: [["Singanallur", 352, 11.0007, 77.028], ["Gandhipuram", 360, 11.0183, 76.9725], ["Ukkadam", 366, 10.988, 76.96]],
  },
  {
    from: "bengaluru",
    to: "panaji",
    start: [["Majestic (Kempegowda Bus Station)", 0, 12.9774, 77.5713], ["Yeshwanthpur", 7, 13.0237, 77.5503], ["Nelamangala", 27, 13.0977, 77.3934]],
    via: [
      ["tumakuru", "Tumakuru KSRTC Bus Stand", 70, 13.3379, 77.1173],
      ["chitradurga", "Chitradurga KSRTC Bus Stand", 200, 14.2251, 76.398],
      ["davangere", "Davangere KSRTC Bus Stand", 262, 14.4644, 75.9218],
      ["haveri", "Haveri Bus Stand", 335, 14.7937, 75.404],
      ["hubballi", "Hosur Bus Terminal, Hubballi", 405, 15.349, 75.142],
      ["dharwad", "Dharwad New Bus Stand", 425, 15.4589, 75.0078],
      ["belagavi", "Belagavi Central Bus Stand", 500, 15.8497, 74.4977],
    ],
    end: [["Mapusa", 596, 15.5915, 73.8089], ["Porvorim", 606, 15.542, 73.824], ["Kadamba Bus Stand Panaji", 612, 15.495, 73.827]],
  },
  {
    from: "bengaluru",
    to: "tirupati",
    start: [["Majestic (Kempegowda Bus Station)", 0, 12.9774, 77.5713], ["KR Puram", 14, 13.0076, 77.695], ["Hoskote", 25, 13.0707, 77.7982]],
    via: [
      ["kolar", "Kolar KSRTC Bus Stand", 68, 13.1362, 78.1291],
      ["mulbagal", "Mulbagal Bus Stand", 98, 13.1635, 78.3934],
      ["palamaner", "Palamaner Bus Stand", 140, 13.2, 78.75],
      ["chittoor", "Chittoor APSRTC Bus Stand", 175, 13.2172, 79.1003],
    ],
    end: [["Tirupati Central Bus Station", 245, 13.6288, 79.4192], ["Alipiri", 250, 13.6503, 79.4157]],
  },
  {
    from: "mumbai",
    to: "pune",
    start: [["Dadar East", 0, 19.0178, 72.8478], ["Sion", 6, 19.039, 72.8619], ["Vashi", 20, 19.0771, 72.9986]],
    via: [
      ["panvel", "Panvel Bus Stand", 40, 18.9894, 73.1175],
      ["lonavala", "Lonavala Bus Stand", 85, 18.7546, 73.4062],
    ],
    end: [["Wakad", 140, 18.5987, 73.7643], ["Shivajinagar", 152, 18.5308, 73.8475], ["Swargate", 157, 18.5018, 73.8636]],
  },
  {
    from: "hyderabad",
    to: "vijayawada",
    start: [["Ameerpet", 0, 17.4375, 78.4483], ["Lakdikapul", 6, 17.404, 78.465], ["LB Nagar", 17, 17.3457, 78.5522]],
    via: [
      ["choutuppal", "Choutuppal Bus Stand", 50, 17.251, 78.897],
      ["suryapet", "Suryapet Bus Stand", 135, 17.1405, 79.623],
      ["kodad", "Kodad Bus Stand", 175, 16.9978, 79.9653],
      ["nandigama", "Nandigama Bus Stand", 215, 16.77, 80.286],
    ],
    end: [["Ramavarappadu Ring", 262, 16.534, 80.664], ["Benz Circle", 267, 16.499, 80.656], ["Pandit Nehru Bus Station", 272, 16.5088, 80.6187]],
  },
  {
    from: "chennai",
    to: "coimbatore",
    start: [["Koyambedu (CMBT)", 0, 13.0694, 80.1948], ["Guindy", 10, 13.0067, 80.2206], ["Tambaram", 25, 12.9249, 80.1]],
    via: [
      ["chengalpattu", "Chengalpattu Bus Stand", 55, 12.6921, 79.9707],
      ["tindivanam", "Tindivanam Bus Stand", 120, 12.234, 79.6551],
      ["villupuram", "Villupuram Bus Stand", 160, 11.9401, 79.4861],
      ["ulundurpet", "Ulundurpet Bus Stand", 200, 11.689, 79.286],
      ["attur", "Attur Bus Stand", 280, 11.596, 78.6],
      ["salem", "Salem New Bus Stand", 335, 11.6702, 78.14],
      ["perundurai", "Perundurai (Erode Bypass)", 395, 11.2753, 77.5826],
    ],
    end: [["Singanallur", 490, 11.0007, 77.028], ["Gandhipuram", 498, 11.0183, 76.9725], ["Ukkadam", 504, 10.988, 76.96]],
  },
  {
    from: "delhi",
    to: "jaipur",
    start: [["Kashmere Gate ISBT", 0, 28.6675, 77.2282], ["Dhaula Kuan", 15, 28.5918, 77.1615]],
    via: [
      ["gurugram", "Gurugram (IFFCO Chowk)", 30, 28.472, 77.072],
      ["manesar", "Manesar", 50, 28.359, 76.938],
      ["dharuhera", "Dharuhera", 72, 28.205, 76.799],
      ["behror", "Behror", 125, 27.887, 76.284],
      ["kotputli", "Kotputli Bus Stand", 150, 27.703, 76.198],
      ["shahpura", "Shahpura", 190, 27.387, 75.959],
    ],
    end: [["Sindhi Camp", 270, 26.923, 75.8], ["Narayan Singh Circle", 273, 26.911, 75.807], ["Durgapura", 282, 26.844, 75.796]],
  },
  {
    from: "delhi",
    to: "manali",
    start: [["Kashmere Gate ISBT", 0, 28.6675, 77.2282], ["Majnu Ka Tilla", 4, 28.7006, 77.2276]],
    via: [
      ["panipat", "Panipat Bus Stand", 90, 29.3909, 76.9635],
      ["karnal", "Karnal Bus Stand", 125, 29.6857, 76.9905],
      ["ambala", "Ambala Cantt Bus Stand", 200, 30.3782, 76.7767],
      ["chandigarh", "Chandigarh ISBT Sector 43", 250, 30.7225, 76.7516],
      ["kiratpur", "Kiratpur Sahib", 320, 31.183, 76.573],
      ["bilaspur", "Bilaspur Bus Stand", 345, 31.338, 76.757],
      ["sundernagar", "Sundernagar Bus Stand", 385, 31.533, 76.893],
      ["mandi", "Mandi Bus Stand", 410, 31.708, 76.931],
      ["kullu", "Kullu Bus Stand", 480, 31.958, 77.109],
    ],
    end: [["Manali Private Bus Stand", 525, 32.244, 77.189], ["Mall Road", 526, 32.2432, 77.1892]],
  },
  {
    from: "delhi",
    to: "agra",
    start: [["Kashmere Gate ISBT", 0, 28.6675, 77.2282], ["Anand Vihar ISBT", 12, 28.6469, 77.3159]],
    via: [
      ["noida", "Noida Sector 37", 22, 28.57, 77.32],
      ["greater-noida", "Greater Noida (Pari Chowk)", 45, 28.465, 77.51],
      ["jewar", "Jewar", 80, 28.122, 77.556],
      ["mathura", "Mathura (Maant)", 150, 27.64, 77.66],
    ],
    end: [["Bhagwan Talkies", 225, 27.2, 77.99], ["Idgah Bus Stand", 232, 27.165, 78.0]],
  },
  {
    from: "bengaluru",
    to: "karwar",
    start: [["Majestic (Kempegowda Bus Station)", 0, 12.9774, 77.5713], ["Yeshwanthpur", 7, 13.0237, 77.5503], ["Nelamangala", 27, 13.0977, 77.3934]],
    via: [
      ["tumakuru", "Tumakuru KSRTC Bus Stand", 70, 13.3379, 77.1173],
      ["chitradurga", "Chitradurga KSRTC Bus Stand", 200, 14.2251, 76.398],
      ["davangere", "Davangere KSRTC Bus Stand", 262, 14.4644, 75.9218],
      ["haveri", "Haveri Bus Stand", 335, 14.7937, 75.404],
      ["hubballi", "Hosur Bus Terminal, Hubballi", 405, 15.349, 75.142],
      ["yellapur", "Yellapur Bus Stand", 480, 14.9637, 74.7101],
      ["ankola", "Ankola Bus Stand", 545, 14.6603, 74.3046],
    ],
    end: [["Karwar KSRTC Bus Stand", 582, 14.8136, 74.1297], ["Kodibag", 585, 14.8372, 74.1281]],
  },
  {
    from: "mangaluru",
    to: "karwar",
    start: [["Hampankatta", 0, 12.8697, 74.843], ["KSRTC Bus Stand Bejai", 3, 12.8851, 74.8445], ["Kottara Chowki", 6, 12.905, 74.836]],
    via: [
      ["surathkal", "Surathkal Bus Stand", 16, 13.008, 74.795],
      ["udupi", "Udupi City Bus Stand", 58, 13.341, 74.747],
      ["kundapura", "Kundapura Bus Stand", 95, 13.6269, 74.6915],
      ["byndoor", "Byndoor Bus Stand", 125, 13.8667, 74.6333],
      ["bhatkal", "Bhatkal Bus Stand", 140, 13.9853, 74.5553],
      ["murdeshwar", "Murdeshwar Bus Stand", 155, 14.094, 74.495],
      ["honnavar", "Honnavar Bus Stand", 180, 14.2798, 74.4439],
      ["kumta", "Kumta Bus Stand", 200, 14.4251, 74.4189],
      ["ankola", "Ankola Bus Stand", 240, 14.6603, 74.3046],
    ],
    end: [["Karwar KSRTC Bus Stand", 276, 14.8136, 74.1297], ["Kodibag", 279, 14.8372, 74.1281]],
  },
  {
    from: "sirsi",
    to: "karwar",
    start: [["Sirsi KSRTC Bus Stand", 0, 14.6195, 74.8354], ["Sirsi Market (Shivaji Chowk)", 2, 14.6142, 74.8399]],
    via: [
      ["kumta", "Kumta Bus Stand", 60, 14.4251, 74.4189],
      ["ankola", "Ankola Bus Stand", 100, 14.6603, 74.3046],
    ],
    end: [["Karwar KSRTC Bus Stand", 136, 14.8136, 74.1297], ["Kodibag", 139, 14.8372, 74.1281]],
  },
  {
    from: "bengaluru",
    to: "sirsi",
    start: [["Majestic (Kempegowda Bus Station)", 0, 12.9774, 77.5713], ["Yeshwanthpur", 7, 13.0237, 77.5503], ["Nelamangala", 27, 13.0977, 77.3934]],
    via: [
      ["tumakuru", "Tumakuru KSRTC Bus Stand", 70, 13.3379, 77.1173],
      ["tiptur", "Tiptur Bus Stand", 140, 13.2563, 76.4776],
      ["arsikere", "Arsikere Bus Stand", 165, 13.314, 76.257],
      ["kadur", "Kadur Bus Stand", 200, 13.553, 76.011],
      ["bhadravathi", "Bhadravathi Bus Stand", 255, 13.8408, 75.7036],
      ["shivamogga", "Shivamogga KSRTC Bus Stand", 275, 13.9299, 75.5681],
      ["sagar", "Sagar Bus Stand", 345, 14.1667, 75.0333],
      ["siddapur", "Siddapur Bus Stand", 385, 14.3437, 74.8945],
    ],
    end: [["Sirsi Market (Shivaji Chowk)", 418, 14.6142, 74.8399], ["Sirsi KSRTC Bus Stand", 420, 14.6195, 74.8354]],
  },
  {
    from: "bengaluru",
    to: "kalaburagi",
    start: [["Majestic (Kempegowda Bus Station)", 0, 12.9774, 77.5713], ["Yeshwanthpur", 7, 13.0237, 77.5503], ["Nelamangala", 27, 13.0977, 77.3934]],
    via: [
      ["tumakuru", "Tumakuru KSRTC Bus Stand", 70, 13.3379, 77.1173],
      ["sira", "Sira Bus Stand", 120, 13.7414, 76.9047],
      ["chitradurga", "Chitradurga KSRTC Bus Stand", 200, 14.2251, 76.398],
      ["hosapete", "Hosapete Bus Stand", 335, 15.2689, 76.3909],
      ["sindhanur", "Sindhanur Bus Stand", 410, 15.77, 76.755],
      ["lingasugur", "Lingasugur Bus Stand", 455, 16.157, 76.521],
      ["shahapur", "Shahapur Bus Stand", 530, 16.697, 76.842],
      ["jewargi", "Jewargi Bus Stand", 570, 17.013, 76.774],
    ],
    end: [["Kalaburagi Central Bus Stand", 610, 17.3297, 76.8343], ["Sedam Road Ring Road", 614, 17.343, 76.855]],
  },
  {
    from: "kalaburagi",
    to: "bidar",
    start: [["Kalaburagi Central Bus Stand", 0, 17.3297, 76.8343], ["Sedam Road Ring Road", 4, 17.343, 76.855]],
    via: [["humnabad", "Humnabad Bus Stand", 70, 17.77, 77.13]],
    end: [["Bidar Central Bus Stand", 115, 17.9149, 77.5046]],
  },
  {
    from: "bengaluru",
    to: "vijayapura",
    start: [["Majestic (Kempegowda Bus Station)", 0, 12.9774, 77.5713], ["Yeshwanthpur", 7, 13.0237, 77.5503], ["Nelamangala", 27, 13.0977, 77.3934]],
    via: [
      ["tumakuru", "Tumakuru KSRTC Bus Stand", 70, 13.3379, 77.1173],
      ["chitradurga", "Chitradurga KSRTC Bus Stand", 200, 14.2251, 76.398],
      ["hosapete", "Hosapete Bus Stand", 335, 15.2689, 76.3909],
      ["ilkal", "Ilkal Bus Stand", 420, 15.9592, 76.1135],
      ["muddebihal", "Muddebihal Bus Stand", 470, 16.338, 76.132],
    ],
    end: [["Vijayapura Central Bus Stand", 545, 16.8302, 75.71]],
  },
  {
    from: "bengaluru",
    to: "ballari",
    start: [["Majestic (Kempegowda Bus Station)", 0, 12.9774, 77.5713], ["Yeshwanthpur", 7, 13.0237, 77.5503], ["Nelamangala", 27, 13.0977, 77.3934]],
    via: [
      ["tumakuru", "Tumakuru KSRTC Bus Stand", 70, 13.3379, 77.1173],
      ["sira", "Sira Bus Stand", 120, 13.7414, 76.9047],
      ["hiriyur", "Hiriyur Bus Stand", 160, 13.944, 76.617],
      ["challakere", "Challakere Bus Stand", 205, 14.312, 76.651],
    ],
    end: [["Ballari Central Bus Stand", 310, 15.1394, 76.9214]],
  },
  {
    from: "bengaluru",
    to: "madikeri",
    start: [["Majestic (Kempegowda Bus Station)", 0, 12.9774, 77.5713], ["Satellite Bus Stand, Mysuru Road", 5, 12.953, 77.543], ["Kengeri TTMC", 14, 12.9077, 77.4826]],
    via: [
      ["channapatna", "Channapatna Bus Stand", 60, 12.6518, 77.2089],
      ["mandya", "Mandya KSRTC Bus Stand", 100, 12.5223, 76.8975],
      ["mysuru", "Mysuru Suburban Bus Stand", 141, 12.3088, 76.6551],
      ["hunsur", "Hunsur Bus Stand", 185, 12.3093, 76.2909],
      ["periyapatna", "Periyapatna Bus Stand", 205, 12.3366, 76.0995],
      ["kushalnagar", "Kushalnagar Bus Stand", 225, 12.4573, 75.9592],
    ],
    end: [["Madikeri KSRTC Bus Stand", 260, 12.4244, 75.7382]],
  },
  {
    from: "bengaluru",
    to: "kumta",
    start: [["Majestic (Kempegowda Bus Station)", 0, 12.9774, 77.5713], ["Yeshwanthpur", 7, 13.0237, 77.5503], ["Nelamangala", 27, 13.0977, 77.3934]],
    via: [
      ["kunigal", "Kunigal Bus Stand", 72, 13.0236, 77.0303],
      ["channarayapatna", "Channarayapatna Bus Stand", 145, 12.9022, 76.3881],
      ["hassan", "Hassan KSRTC Bus Stand", 183, 13.0072, 76.0962],
      ["sakleshpur", "Sakleshpur Bus Stand", 222, 12.9454, 75.7791],
      ["uppinangady", "Uppinangady Bus Stand", 290, 12.8371, 75.2489],
      ["bantwal", "BC Road (Bantwal)", 318, 12.8833, 75.0333],
      ["mangaluru", "KSRTC Bus Stand Bejai, Mangaluru", 342, 12.8851, 74.8445],
      ["surathkal", "Surathkal Bus Stand", 355, 13.008, 74.795],
      ["udupi", "Udupi City Bus Stand", 397, 13.341, 74.747],
      ["kundapura", "Kundapura Bus Stand", 434, 13.6269, 74.6915],
      ["byndoor", "Byndoor Bus Stand", 464, 13.8667, 74.6333],
      ["bhatkal", "Bhatkal Bus Stand", 479, 13.9853, 74.5553],
      ["murdeshwar", "Murdeshwar Bus Stand", 494, 14.094, 74.495],
      ["honnavar", "Honnavar Bus Stand", 519, 14.2798, 74.4439],
    ],
    end: [["Kumta Bus Stand", 539, 14.4251, 74.4189]],
  },
  {
    from: "bengaluru",
    to: "bidar",
    start: [["Majestic (Kempegowda Bus Station)", 0, 12.9774, 77.5713], ["Yeshwanthpur", 7, 13.0237, 77.5503], ["Nelamangala", 27, 13.0977, 77.3934]],
    via: [
      ["tumakuru", "Tumakuru KSRTC Bus Stand", 70, 13.3379, 77.1173],
      ["sira", "Sira Bus Stand", 120, 13.7414, 76.9047],
      ["chitradurga", "Chitradurga KSRTC Bus Stand", 200, 14.2251, 76.398],
      ["hosapete", "Hosapete Bus Stand", 335, 15.2689, 76.3909],
      ["sindhanur", "Sindhanur Bus Stand", 410, 15.77, 76.755],
      ["lingasugur", "Lingasugur Bus Stand", 455, 16.157, 76.521],
      ["shahapur", "Shahapur Bus Stand", 530, 16.697, 76.842],
      ["jewargi", "Jewargi Bus Stand", 570, 17.013, 76.774],
      ["kalaburagi", "Kalaburagi Central Bus Stand", 610, 17.3297, 76.8343],
      ["humnabad", "Humnabad Bus Stand", 676, 17.77, 77.13],
    ],
    end: [["Bidar Central Bus Stand", 721, 17.9149, 77.5046]],
  },
];

/** Towns bus routes call at that are not in the base city list: id, name, state. */
export const BUS_TOWNS: { id: string; name: string; state: string }[] = [
  ["bidadi", "Bidadi", "Karnataka"], ["ramanagara", "Ramanagara", "Karnataka"], ["channapatna", "Channapatna", "Karnataka"],
  ["maddur", "Maddur", "Karnataka"], ["mandya", "Mandya", "Karnataka"], ["srirangapatna", "Srirangapatna", "Karnataka"],
  ["hosur", "Hosur", "Tamil Nadu"], ["krishnagiri", "Krishnagiri", "Tamil Nadu"], ["vaniyambadi", "Vaniyambadi", "Tamil Nadu"],
  ["ambur", "Ambur", "Tamil Nadu"], ["vellore", "Vellore", "Tamil Nadu"], ["ranipet", "Ranipet (Walajapet)", "Tamil Nadu"],
  ["sriperumbudur", "Sriperumbudur", "Tamil Nadu"], ["devanahalli", "Devanahalli", "Karnataka"], ["bagepalli", "Bagepalli", "Karnataka"],
  ["penukonda", "Penukonda", "Andhra Pradesh"], ["anantapur", "Anantapur", "Andhra Pradesh"], ["gooty", "Gooty", "Andhra Pradesh"],
  ["kurnool", "Kurnool", "Andhra Pradesh"], ["jadcherla", "Jadcherla", "Telangana"], ["shamshabad", "Shamshabad", "Telangana"],
  ["kunigal", "Kunigal", "Karnataka"], ["channarayapatna", "Channarayapatna", "Karnataka"], ["hassan", "Hassan", "Karnataka"],
  ["sakleshpur", "Sakleshpur", "Karnataka"], ["uppinangady", "Uppinangady", "Karnataka"], ["bantwal", "Bantwal (BC Road)", "Karnataka"],
  ["dharmapuri", "Dharmapuri", "Tamil Nadu"], ["perundurai", "Perundurai (Erode)", "Tamil Nadu"], ["palakkad", "Palakkad", "Kerala"],
  ["thrissur", "Thrissur", "Kerala"], ["angamaly", "Angamaly", "Kerala"], ["tumakuru", "Tumakuru", "Karnataka"], ["sira", "Sira", "Karnataka"],
  ["chitradurga", "Chitradurga", "Karnataka"], ["ranebennur", "Ranebennur", "Karnataka"], ["haveri", "Haveri", "Karnataka"],
  ["dharwad", "Dharwad", "Karnataka"], ["kolar", "Kolar", "Karnataka"], ["mulbagal", "Mulbagal", "Karnataka"],
  ["palamaner", "Palamaner", "Andhra Pradesh"], ["chittoor", "Chittoor", "Andhra Pradesh"], ["panvel", "Panvel", "Maharashtra"],
  ["lonavala", "Lonavala", "Maharashtra"], ["choutuppal", "Choutuppal", "Telangana"], ["suryapet", "Suryapet", "Telangana"],
  ["kodad", "Kodad", "Telangana"], ["nandigama", "Nandigama", "Andhra Pradesh"], ["chengalpattu", "Chengalpattu", "Tamil Nadu"],
  ["tindivanam", "Tindivanam", "Tamil Nadu"], ["villupuram", "Villupuram", "Tamil Nadu"], ["ulundurpet", "Ulundurpet", "Tamil Nadu"],
  ["attur", "Attur", "Tamil Nadu"], ["gurugram", "Gurugram", "Haryana"], ["manesar", "Manesar", "Haryana"], ["dharuhera", "Dharuhera", "Haryana"],
  ["behror", "Behror", "Rajasthan"], ["kotputli", "Kotputli", "Rajasthan"], ["shahpura", "Shahpura", "Rajasthan"],
  ["panipat", "Panipat", "Haryana"], ["karnal", "Karnal", "Haryana"], ["ambala", "Ambala", "Haryana"], ["kiratpur", "Kiratpur Sahib", "Punjab"],
  ["bilaspur", "Bilaspur (HP)", "Himachal Pradesh"], ["sundernagar", "Sundernagar", "Himachal Pradesh"], ["mandi", "Mandi", "Himachal Pradesh"],
  ["kullu", "Kullu", "Himachal Pradesh"], ["noida", "Noida", "Uttar Pradesh"], ["greater-noida", "Greater Noida", "Uttar Pradesh"],
  ["jewar", "Jewar", "Uttar Pradesh"], ["mathura", "Mathura", "Uttar Pradesh"],
  ["karwar", "Karwar", "Karnataka"], ["yellapur", "Yellapur", "Karnataka"], ["ankola", "Ankola", "Karnataka"],
  ["surathkal", "Surathkal", "Karnataka"], ["kundapura", "Kundapura", "Karnataka"], ["byndoor", "Byndoor", "Karnataka"],
  ["bhatkal", "Bhatkal", "Karnataka"], ["murdeshwar", "Murdeshwar", "Karnataka"], ["honnavar", "Honnavar", "Karnataka"],
  ["kumta", "Kumta", "Karnataka"], ["sirsi", "Sirsi", "Karnataka"], ["tiptur", "Tiptur", "Karnataka"], ["arsikere", "Arsikere", "Karnataka"],
  ["kadur", "Kadur", "Karnataka"], ["bhadravathi", "Bhadravathi", "Karnataka"], ["shivamogga", "Shivamogga", "Karnataka"],
  ["sagar", "Sagar", "Karnataka"], ["siddapur", "Siddapur (Uttara Kannada)", "Karnataka"], ["kalaburagi", "Kalaburagi (Gulbarga)", "Karnataka"],
  ["hosapete", "Hosapete", "Karnataka"], ["sindhanur", "Sindhanur", "Karnataka"], ["lingasugur", "Lingasugur", "Karnataka"],
  ["shahapur", "Shahapur", "Karnataka"], ["jewargi", "Jewargi", "Karnataka"], ["bidar", "Bidar", "Karnataka"], ["humnabad", "Humnabad", "Karnataka"],
  ["vijayapura", "Vijayapura (Bijapur)", "Karnataka"], ["ilkal", "Ilkal", "Karnataka"], ["muddebihal", "Muddebihal", "Karnataka"],
  ["ballari", "Ballari (Bellary)", "Karnataka"], ["hiriyur", "Hiriyur", "Karnataka"], ["challakere", "Challakere", "Karnataka"],
  ["hunsur", "Hunsur", "Karnataka"], ["periyapatna", "Periyapatna", "Karnataka"], ["kushalnagar", "Kushalnagar", "Karnataka"],
].map(([id, name, state]) => ({ id: id!, name: name!, state: state! }));

export function busCorridor(from: string, to: string): { corridor: BusCorridor; reversed: boolean } | null {
  for (const c of BUS_CORRIDORS) {
    if (c.from === from && c.to === to) return { corridor: c, reversed: false };
    if (c.from === to && c.to === from) return { corridor: c, reversed: true };
  }
  return null;
}

export type BusStopKind = "BOARDING" | "STOP" | "DROPPING";
export interface BusRouteStop extends BusPoint {
  kind: BusStopKind;
  cityId: string;
  km: number;
}

/** Every point the bus calls at, in order: boarding points, towns on the way, dropping points. */
export function busStops(bus: Pick<Bus, "fromCityId" | "toCityId" | "boardingPoints" | "droppingPoints" | "via" | "durationMin">): BusRouteStop[] {
  const via = bus.via ?? [];
  const total = bus.droppingPoints.at(-1)?.km ?? Math.round((bus.durationMin / 60) * 55);
  const n = bus.boardingPoints.length;
  const m = bus.droppingPoints.length;
  return [
    ...bus.boardingPoints.map((p, i) => ({ ...p, kind: "BOARDING" as const, cityId: p.cityId ?? bus.fromCityId, km: p.km ?? i * 6 })),
    ...via.map((p) => ({ ...p, kind: "STOP" as const, cityId: p.cityId ?? bus.fromCityId, km: p.km ?? 0 })),
    ...bus.droppingPoints.map((p, i) => ({ ...p, kind: "DROPPING" as const, cityId: p.cityId ?? bus.toCityId, km: p.km ?? total - (m - 1 - i) * 5 })),
  ].map((p, i, all) => (i < n || p.km || i === 0 ? p : { ...p, km: all[i - 1]!.km }));
}

/** Cities the bus serves, in order (a city with several points once). */
export function busCities(bus: Parameters<typeof busStops>[0]): string[] {
  const out: string[] = [];
  for (const s of busStops(bus)) if (out[out.length - 1] !== s.cityId) out.push(s.cityId);
  return out;
}

export interface BusSegment {
  boarding: BusRouteStop[];
  dropping: BusRouteStop[];
  /** Share of the full-route fare this journey costs (1 for the whole route). */
  fareShare: number;
}

/** The part of a bus's route from one city to another, if the bus serves both in that order. */
export function busSegment(bus: Parameters<typeof busStops>[0], fromCityId: string, toCityId: string): BusSegment | null {
  const stops = busStops(bus);
  const boarding = stops.filter((s) => s.cityId === fromCityId && s.kind !== "DROPPING");
  if (!boarding.length) return null;
  const lastBoard = stops.indexOf(boarding[boarding.length - 1]!);
  const dropping = stops.filter((s, i) => i > lastBoard && s.cityId === toCityId && s.kind !== "BOARDING");
  if (!dropping.length) return null;
  const full = Math.max(1, stops[stops.length - 1]!.km - stops[0]!.km);
  const share = Math.min(1, Math.max(0.05, (dropping[dropping.length - 1]!.km - boarding[0]!.km) / full));
  return { boarding, dropping, fareShare: fromCityId === bus.fromCityId && toCityId === bus.toCityId ? 1 : share };
}

/** Fare share between two of the bus's points, by the cities they are in. */
export function busFareShare(bus: Parameters<typeof busStops>[0], boardingId: string, droppingId: string): { share: number; boarding: BusRouteStop; dropping: BusRouteStop } | null {
  const stops = busStops(bus);
  const bi = stops.findIndex((s) => s.id === boardingId);
  const di = stops.findIndex((s) => s.id === droppingId);
  if (bi < 0 || di <= bi || stops[bi]!.kind === "DROPPING" || stops[di]!.kind === "BOARDING") return null;
  const seg = busSegment(bus, stops[bi]!.cityId, stops[di]!.cityId);
  if (!seg) return null;
  return { share: seg.fareShare, boarding: stops[bi]!, dropping: stops[di]! };
}

/** Full-route fare (rupees) scaled to a journey's share, rounded to ₹10 and never under ₹99. */
export const busShareRupees = (fullRupees: number, share: number) => (share >= 1 ? fullRupees : Math.max(99, Math.round((fullRupees * share) / 10) * 10));

/** When the bus is at a point on the run that starts on `startDate` (epoch ms). */
export const busPointEpoch = (startDate: string, p: Pick<BusPoint, "time" | "dayOffset">) => istToEpoch(startDate, p.time, p.dayOffset ?? 0);

/** The run's start date for a journey that boards in `fromCityId` on `travelDate` (a town after midnight is a day later). */
export function busStartDateFor(bus: Parameters<typeof busStops>[0], fromCityId: string, travelDate: string): string {
  const p = busStops(bus).find((s) => s.cityId === fromCityId && s.kind !== "DROPPING");
  return p ? addDays(travelDate, -(p.dayOffset ?? 0)) : travelDate;
}
