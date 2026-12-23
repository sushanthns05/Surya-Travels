import { SUBSTATION_ROWS, SUBSTATION_STATES } from "./substations";

/**
 * Indian railway stations available in Surya Travels search.
 *
 * Station names and codes are public, factual identifiers following the Indian Railways station-code
 * convention, compiled for this project (not copied from any third-party website). The list covers major
 * junctions and city stations in every region. Trains running between them in the demo inventory are
 * SIMULATED Surya Travels demo services.
 */
export interface Station {
  code: string;
  name: string;
  city: string;
  state: string;
  /** Map position, set on stations added by admins (built-in stations keep theirs in tracking/geo.ts). */
  lat?: number;
  lng?: number;
  /** True for stations an admin added at runtime (stored in Firestore `stations`). */
  custom?: boolean;
  /** A substation (halt): only Surya Local trains stop here; Express and Superfast trains run through. */
  halt?: boolean;
  /** A smaller town's station: only trains timetabled for it call there; others run through, as at a halt. */
  minor?: boolean;
  /** Where a halt lies: between two stations, as a fraction of the distance from the first (for the map). */
  between?: [from: string, to: string, fraction: number];
}

type Row = [code: string, name: string, city: string];
const S = (state: string, rows: Row[]): Station[] => rows.map(([code, name, city]) => ({ code, name, city, state }));

/** Substations (halts) on Surya's Local lines in Karnataka: only Local trains stop at them. */
type HaltRow = [code: string, name: string, city: string, between: [string, string, number]];
const HALT_ROWS: HaltRow[] = [
  ["HJL", "Hejjala", "Ramanagara", ["KGI", "RMGM", 0.303]],
  ["SRGP", "Srirangapatna", "Srirangapatna", ["MYA", "MYS", 0.689]],
  ["CBV", "Chikkabanavara", "Bengaluru", ["YPR", "TK", 0.141]],
  ["DBS", "Dobbspet", "Dobbspet", ["YPR", "TK", 0.688]],
  ["KIAT", "Kyatsandra", "Tumakuru", ["YPR", "TK", 0.938]],
  ["DVI", "Devanagonthi", "Hoskote", ["KJM", "BWT", 0.31]],
  ["MLO", "Malur", "Malur", ["KJM", "BWT", 0.655]],
  ["TCL", "Tyakal", "Kolar", ["KJM", "BWT", 0.828]],
  ["CRLM", "Carmelaram", "Bengaluru", ["KJM", "HSRA", 0.464]],
  ["HLE", "Heelalige", "Anekal", ["KJM", "HSRA", 0.714]],
  ["AEK", "Anekal Road", "Anekal", ["KJM", "HSRA", 0.893]],
  ["TOK", "Thokur", "Mangaluru", ["MAQ", "SL", 0.682]],
  ["INJE", "Innanje", "Udupi", ["PADD", "UD", 0.6]],
  ["SNPR", "Senapura", "Kundapura", ["KUDA", "BYNR", 0.333]],
  ["BJUR", "Bijoor", "Byndoor", ["KUDA", "BYNR", 0.667]],
  ["SHRR", "Shiroor", "Bhatkal", ["BYNR", "BTJL", 0.5]],
  ["MNKI", "Manki", "Honnavar", ["MRDW", "HNA", 0.5]],
  ["MRJN", "Mirjan", "Kumta", ["KT", "GOK", 0.538]],
  ["DNGL", "Donigal", "Sakleshpur", ["SKLR", "SBHR", 0.164]],
  ["KDBL", "Kodimbala", "Kadaba", ["SBHR", "PUT", 0.419]],
  ["FRGP", "Farangipete", "Bantwal", ["BANT", "MAJN", 0.45]],
  // Mangaluru line down the Shiradi ghat (Sakleshpur – Mangaluru Jn, 134 km, not by Subrahmanya Road).
  ["SRGH", "Shiradi Ghat", "Kadaba", ["SKLR", "MAJN", 0.1836]],
  ["GNDY", "Gundya", "Kadaba", ["SKLR", "MAJN", 0.3433]],
  ["UPNG", "Uppinangadi", "Puttur", ["SKLR", "MAJN", 0.6866]],
  ["BGLA", "Belagola", "Mysuru", ["MYS", "KRNR", 0.263]],
  ["SGKT", "Sagarakatte", "Krishnarajanagara", ["MYS", "KRNR", 0.658]],
  ["CNKT", "Chunchanakatte", "Krishnarajanagara", ["KRNR", "HLN", 0.37]],
  ["NMGA", "Nelamangala", "Nelamangala", ["YPR", "KNGL", 0.358]],
  ["SLRU", "Solur", "Magadi", ["YPR", "KNGL", 0.657]],
  ["YDR", "Yediyur", "Kunigal", ["KNGL", "CNPT", 0.297]],
  ["SBGL", "Shravanabelagola", "Channarayapatna", ["KNGL", "CNPT", 0.77]],
  ["SNGM", "Shantigrama", "Hassan", ["CNPT", "HAS", 0.5]],
];
const HALTS: Station[] = HALT_ROWS.map(([code, name, city, between]) => ({ code, name: `${name} Halt`, city, state: "Karnataka", halt: true, between }));
/** Towns on the Bengaluru – Mysuru line where the Express trains of that line stop (places from OpenStreetMap). */
const MINOR_STATIONS: Station[] = (
  [
    ["BID", "Bidadi", "Bidadi", 12.8006, 77.3902],
    ["MAD", "Maddur", "Maddur", 12.6047, 77.0497],
    ["PANP", "Pandavapura", "Pandavapura", 12.4638, 76.6811],
  ] as const
).map(([code, name, city, lat, lng]) => ({ code, name, city, state: "Karnataka", lat, lng, minor: true }));
/** Substations at real railway stations across the network (scripts/pick-substations.mjs). */
const SUBSTATIONS: Station[] = SUBSTATION_ROWS.map(([code, name, state, lat, lng]) => ({ code, name: `${name} Halt`, city: name, state: SUBSTATION_STATES[state]!, lat, lng, halt: true }));

export const STATIONS: Station[] = [
  ...S("Karnataka", [
    ["SBC", "KSR Bengaluru City Jn", "Bengaluru"], ["YPR", "Yesvantpur Jn", "Bengaluru"], ["SMVB", "SMVT Bengaluru", "Bengaluru"],
    ["KJM", "Krishnarajapuram", "Bengaluru"], ["BNC", "Bengaluru Cantonment", "Bengaluru"], ["BAND", "Banaswadi", "Bengaluru"],
    ["KGI", "Kengeri", "Bengaluru"], ["MYA", "Mandya", "Mandya"], ["MYS", "Mysuru Jn", "Mysuru"], ["TK", "Tumakuru", "Tumakuru"],
    ["ASK", "Arsikere Jn", "Arsikere"], ["HAS", "Hassan Jn", "Hassan"], ["SKLR", "Sakleshpur", "Sakleshpur"],
    ["MAQ", "Mangaluru Central", "Mangaluru"], ["MAJN", "Mangaluru Jn", "Mangaluru"], ["UD", "Udupi", "Udupi"],
    ["DVG", "Davangere", "Davangere"], ["UBL", "SSS Hubballi Jn", "Hubballi"], ["DWR", "Dharwad", "Dharwad"],
    ["BGM", "Belagavi", "Belagavi"], ["KLBG", "Kalaburagi (Gulbarga)", "Kalaburagi"], ["WADI", "Wadi Jn", "Wadi"],
    ["BWT", "Bangarapet Jn", "Bangarapet"], ["BAY", "Ballari Jn", "Ballari"], ["HPT", "Hosapete Jn", "Hosapete"],
    ["SMET", "Shivamogga Town", "Shivamogga"], ["BJP", "Vijayapura", "Vijayapura"], ["GDG", "Gadag Jn", "Gadag"],
    ["BIDR", "Bidar", "Bidar"], ["RNR", "Ranibennur", "Ranibennur"], ["CTA", "Chitradurga", "Chitradurga"],
    // Coastal Karnataka (Konkan Railway)
    ["SL", "Surathkal", "Surathkal"], ["MULK", "Mulki", "Mulki"], ["PADD", "Padubidri", "Padubidri"], ["BKJ", "Barkur", "Barkur"],
    ["KRNR", "Krishnarajanagara", "Krishnarajanagara"], ["RMGM", "Ramanagaram", "Ramanagara"], ["CPT", "Channapatna", "Channapatna"], ["HLN", "Holenarasipur", "Holenarasipur"], ["KUDA", "Kundapura", "Kundapura"], ["BYNR", "Byndoor Mookambika Road", "Byndoor"], ["BTJL", "Bhatkal", "Bhatkal"],
    ["MRDW", "Murdeshwar", "Murdeshwar"], ["HNA", "Honnavar", "Honnavar"], ["KT", "Kumta", "Kumta"], ["GOK", "Gokarna Road", "Gokarna"],
    ["ANKL", "Ankola", "Ankola"], ["KAWR", "Karwar", "Karwar"],
    // Surya Travels network: North Karnataka, Malnad and Kalyana-Karnataka stations
    ["SRSI", "Sirsi", "Sirsi"], ["SDPR", "Siddapur", "Siddapur"], ["SAGR", "Sagar", "Sagar"], ["YLP", "Yellapur", "Yellapur"],
    ["HVR", "Haveri", "Haveri"], ["KBL", "Koppal", "Koppal"], ["GVT", "Gangavathi", "Gangavathi"], ["SNDR", "Sindhanur", "Sindhanur"],
    ["LSGR", "Lingasugur", "Lingasugur"], ["RC", "Raichur", "Raichur"], ["YG", "Yadgir", "Yadgir"], ["SRPR", "Shorapur", "Shorapur"],
    ["SDB", "Shahabad", "Shahabad"], ["HMBD", "Humnabad", "Humnabad"], ["BSKL", "Basavakalyan", "Basavakalyan"],
    ["GKK", "Gokak", "Gokak"], ["MUDL", "Mudhol", "Mudhol"], ["JKD", "Jamkhandi", "Jamkhandi"], ["BGK", "Bagalkot", "Bagalkot"],
    ["BDM", "Badami", "Badami"], ["ILKL", "Ilkal", "Ilkal"], ["KSTG", "Kushtagi", "Kushtagi"], ["SNDG", "Sindagi", "Sindagi"],
    ["INDI", "Indi", "Indi"], ["ATHN", "Athani", "Athani"],
    // Added from the Surya stations report
    ["LK", "Alnavar Jn", "Alnavar"], ["BYPL", "Baiyyappanahalli", "Bengaluru"], ["BGMU", "Banashankari", "Bengaluru"], ["BLR", "Bangarpet East", "Kolar"], ["BANT", "Bantwal", "Bantwal"], ["BGMN", "Belagavi Cantt", "Belagavi"], ["DRU", "Bhadravati", "Bhadravati"], ["BHAL", "Bhalki", "Bhalki"], ["BIR", "Birur Jn", "Birur"], ["CMNR", "Chamarajanagar", "Chamarajanagar"], ["CBP", "Chikkaballapur", "Chikkaballapur"], ["CMGR", "Chikkamagaluru", "Chikkamagaluru"], ["DBU", "Doddaballapur", "Doddaballapur"], ["KIG", "Kadur Jn", "Kadur"], ["KRN", "Karkala", "Karkala"], ["KOZ", "Kolar", "Kolar"], ["KGG", "Krishnarajanagara", "Krishnarajanagara"], ["KBG", "Kudachi", "Kudachi"], ["LWR", "Londa Jn", "Londa"], ["NTW", "Nanjangud Town", "Nanjangud"], ["PUT", "Puttur (Kabaka)", "Puttur"], ["RBG", "Raibag", "Raibag"], ["SRF", "Sagara Jambagaru", "Sagar"], ["SPT", "Sampige Road", "Tumakuru"], ["SDT", "Sedam", "Sedam"], ["DMM2", "Srinivaspur", "Srinivaspur"], ["SBHR", "Subrahmanya Road", "Kukke Subrahmanya"], ["KNGL", "Kunigal", "Kunigal"], ["CNPT", "Channarayapatna", "Channarayapatna"], ["TLGP", "Talguppa", "Sagar"], ["TK2", "Tiptur", "Tiptur"], ["TNGL", "Toranagallu Jn", "Ballari"], ["WFD", "Whitefield", "Bengaluru"], ["YLM", "Yelahanka Jn", "Bengaluru"]
  ]),
  ...S("Tamil Nadu", [
    ["MAS", "MGR Chennai Central", "Chennai"], ["MS", "Chennai Egmore", "Chennai"], ["TBM", "Tambaram", "Chennai"],
    ["PER", "Perambur", "Chennai"], ["KPD", "Katpadi Jn", "Vellore"], ["AJJ", "Arakkonam Jn", "Arakkonam"],
    ["JTJ", "Jolarpettai Jn", "Jolarpettai"], ["SA", "Salem Jn", "Salem"], ["ED", "Erode Jn", "Erode"],
    ["TUP", "Tiruppur", "Tiruppur"], ["CBE", "Coimbatore Jn", "Coimbatore"], ["MDU", "Madurai Jn", "Madurai"],
    ["TPJ", "Tiruchchirappalli Jn", "Tiruchirappalli"], ["TEN", "Tirunelveli Jn", "Tirunelveli"], ["CAPE", "Kanniyakumari", "Kanniyakumari"],
    ["NCJ", "Nagercoil Jn", "Nagercoil"], ["VM", "Villupuram Jn", "Villupuram"], ["CGL", "Chengalpattu Jn", "Chengalpattu"],
    ["DG", "Dindigul Jn", "Dindigul"], ["TJ", "Thanjavur Jn", "Thanjavur"], ["KMU", "Kumbakonam", "Kumbakonam"],
    ["RMM", "Rameswaram", "Rameswaram"], ["TN", "Thoothukudi", "Thoothukudi"], ["HSRA", "Hosur", "Hosur"],
    ["UAM", "Udhagamandalam", "Ooty"], ["MTP", "Mettupalayam", "Mettupalayam"], ["KRR", "Karur Jn", "Karur"],
    // Added from the Surya stations report
    ["AVD", "Avadi", "Chennai"], ["MSB", "Chennai Beach", "Chennai"], ["CDM", "Chidambaram", "Chidambaram"], ["CUPJ", "Cuddalore Port Jn", "Cuddalore"], ["DPJ", "Dharmapuri", "Dharmapuri"], ["GYM", "Guindy", "Chennai"], ["GPD", "Gummidipoondi", "Gummidipoondi"], ["KGI2", "Kanchipuram", "Kanchipuram"], ["CJ", "Kanchipuram East", "Kanchipuram"], ["KKDI", "Karaikkudi Jn", "Karaikkudi"], ["CVP", "Kovilpatti", "Kovilpatti"], ["KJM2", "Krishnagiri", "Krishnagiri"], ["MTT", "Mambalam", "Chennai"], ["MNM", "Manamadurai Jn", "Manamadurai"], ["MV", "Mayiladuthurai Jn", "Mayiladuthurai"], ["MAP", "Morappur", "Dharmapuri"], ["NGL", "Nagapattinam", "Nagapattinam"], ["NMKL", "Namakkal", "Namakkal"], ["PLNI", "Palani", "Palani"], ["PTJ", "Podanur Jn", "Coimbatore"], ["POY", "Pollachi Jn", "Pollachi"], ["PDKT", "Pudukkottai", "Pudukkottai"], ["PGR", "Pugalur", "Karur"], ["SXT", "Sankarankovil", "Sankarankovil"], ["SRT", "Sattur", "Sattur"], ["SCT", "Sengottai", "Sengottai"], ["SVKS", "Sivakasi", "Sivakasi"], ["TSI", "Tenkasi Jn", "Tenkasi"], ["TRL", "Tiruvallur", "Tiruvallur"], ["TVM", "Tiruvannamalai", "Tiruvannamalai"], ["TVR", "Tiruvarur Jn", "Tiruvarur"], ["TNPM", "Tondiarpet", "Chennai"], ["VLNK", "Velankanni", "Velankanni"], ["VLR", "Vellore Cantt", "Vellore"], ["VPT", "Virudhunagar Jn", "Virudhunagar"], ["VRI", "Vriddhachalam Jn", "Vriddhachalam"]
  ]),
  ...S("Kerala", [
    ["TVC", "Thiruvananthapuram Central", "Thiruvananthapuram"], ["QLN", "Kollam Jn", "Kollam"], ["KYJ", "Kayamkulam Jn", "Kayamkulam"],
    ["ALLP", "Alappuzha", "Alappuzha"], ["KTYM", "Kottayam", "Kottayam"], ["ERS", "Ernakulam Jn", "Kochi"],
    ["ERN", "Ernakulam Town", "Kochi"], ["AWY", "Aluva", "Aluva"], ["TCR", "Thrissur", "Thrissur"],
    ["SRR", "Shoranur Jn", "Shoranur"], ["PGT", "Palakkad Jn", "Palakkad"], ["CLT", "Kozhikode", "Kozhikode"],
    ["CAN", "Kannur", "Kannur"], ["KGQ", "Kasaragod", "Kasaragod"], ["TIR", "Tirur", "Tirur"], ["VAK", "Varkala Sivagiri", "Varkala"],
    // Added from the Surya stations report
    ["AFK", "Angamaly", "Angamaly"], ["CKI", "Chalakudy", "Chalakudy"], ["CGY", "Changanassery", "Changanassery"], ["CNGR", "Chengannur", "Chengannur"], ["GUV", "Guruvayur", "Guruvayur"], ["IJK", "Irinjalakuda", "Irinjalakuda"], ["KZE", "Kanhangad", "Kanhangad"], ["KPY", "Karunagappally", "Karunagappally"], ["KCVL", "Kochuveli", "Thiruvananthapuram"], ["KMQ", "Kumbalam", "Kochi"], ["KTU", "Kuttippuram", "Kuttippuram"], ["MVLK", "Mavelikara", "Mavelikara"], ["NTA", "Neyyattinkara", "Neyyattinkara"], ["NIL", "Nilambur Road", "Nilambur"], ["NLE", "Nileshwar", "Nileshwar"], ["OTP", "Ottappalam", "Ottappalam"], ["PGI", "Parappanangadi", "Malappuram"], ["PVK", "Paravur", "Kollam"], ["PTB", "Pattambi", "Pattambi"], ["PAY", "Payyanur", "Payyanur"], ["PUU", "Punalur", "Punalur"], ["QLD", "Quilandy", "Koyilandy"], ["STKT", "Sasthamkotta", "Kollam"], ["TLY", "Thalassery", "Thalassery"], ["TRVL", "Tiruvalla", "Tiruvalla"], ["BDJ", "Vadakara", "Vadakara"], ["WKI", "Wadakkanchery", "Thrissur"]
  ]),
  ...S("Telangana", [
    ["SC", "Secunderabad Jn", "Hyderabad"], ["HYB", "Hyderabad Deccan", "Hyderabad"], ["KCG", "Kacheguda", "Hyderabad"],
    ["LPI", "Lingampalli", "Hyderabad"], ["CHZ", "Charlapalli", "Hyderabad"], ["MBNR", "Mahbubnagar", "Mahbubnagar"],
    ["KZJ", "Kazipet Jn", "Warangal"], ["WL", "Warangal", "Warangal"], ["KMT", "Khammam", "Khammam"],
    ["NZB", "Nizamabad Jn", "Nizamabad"], ["KRMR", "Karimnagar", "Karimnagar"], ["BPQ", "Balharshah", "Balharshah"],
    // Added from the Surya stations report
    ["ADB", "Adilabad", "Adilabad"], ["BSX", "Basar", "Basar"], ["BMT", "Begumpet", "Hyderabad"], ["BG", "Bhongir", "Bhongir"], ["DKJ", "Dornakal Jn", "Dornakal"], ["FM", "Falaknuma", "Hyderabad"], ["GWD", "Gadwal Jn", "Gadwal"], ["JCL", "Jadcherla", "Jadcherla"], ["ZN", "Jangaon", "Jangaon"], ["KMC", "Kamareddy", "Kamareddy"], ["MDR", "Madhira", "Madhira"], ["MABD", "Mahbubabad", "Mahbubabad"], ["MCI", "Mancherial", "Mancherial"], ["MED", "Medchal", "Medchal"], ["MRGA", "Miryalaguda", "Miryalaguda"], ["MLY", "Moula Ali", "Hyderabad"], ["NLDA", "Nalgonda", "Nalgonda"], ["PDPL", "Peddapalli Jn", "Peddapalli"], ["RDM", "Ramagundam", "Ramagundam"], ["SKZR", "Sirpur Kaghaznagar", "Kaghaznagar"], ["TDU", "Tandur", "Tandur"], ["VKB", "Vikarabad Jn", "Vikarabad"], ["ZHB", "Zahirabad", "Zahirabad"]
  ]),
  ...S("Andhra Pradesh", [
    ["BZA", "Vijayawada Jn", "Vijayawada"], ["VSKP", "Visakhapatnam", "Visakhapatnam"], ["RJY", "Rajahmundry", "Rajahmundry"],
    ["SLO", "Samalkot Jn", "Samalkot"], ["GNT", "Guntur Jn", "Guntur"], ["NLR", "Nellore", "Nellore"], ["OGL", "Ongole", "Ongole"],
    ["TPTY", "Tirupati", "Tirupati"], ["RU", "Renigunta Jn", "Renigunta"], ["GTL", "Guntakal Jn", "Guntakal"],
    ["KRNT", "Kurnool City", "Kurnool"], ["DMM", "Dharmavaram Jn", "Dharmavaram"], ["ATP", "Anantapur", "Anantapur"],
    ["KDP", "Kadapa", "Kadapa"], ["NDL", "Nandyal Jn", "Nandyal"], ["EE", "Eluru", "Eluru"], ["VZM", "Vizianagaram Jn", "Vizianagaram"],
    ["SKM", "Srikakulam Road", "Srikakulam"], ["TEL", "Tenali Jn", "Tenali"], ["CTO", "Chittoor", "Chittoor"],
    // Added from the Surya stations report
    ["AD", "Adoni", "Adoni"], ["AKP", "Anakapalle", "Anakapalle"], ["BPP", "Bapatla", "Bapatla"], ["BVRM", "Bhimavaram Jn", "Bhimavaram"], ["BVRT", "Bhimavaram Town", "Bhimavaram"], ["BZM", "Bhimili", "Visakhapatnam"], ["CLX", "Chirala", "Chirala"], ["DHNE", "Dhone Jn", "Dhone"], ["DVD", "Duvvada", "Visakhapatnam"], ["GY", "Gooty Jn", "Gooty"], ["GDV", "Gudivada Jn", "Gudivada"], ["GDR", "Gudur Jn", "Gudur"], ["COA", "Kakinada Port", "Kakinada"], ["CCT", "Kakinada Town", "Kakinada"], ["KOU", "Kavali", "Kavali"], ["KVR", "Kovvur", "Kovvur"], ["KCC", "Krishna Canal", "Vijayawada"], ["KGL", "Kuppam", "Kuppam"], ["MALM", "Manthralayam Road", "Mantralayam"], ["MRK", "Markapur Road", "Markapur"], ["NS", "Narasapur", "Narasapur"], ["NRT", "Narasaraopet", "Narasaraopet"], ["NDD", "Nidadavolu Jn", "Nidadavolu"], ["PAK", "Pakala Jn", "Pakala"], ["PKO", "Palakollu", "Palakollu"], ["PSA", "Palasa", "Palasa"], ["PKD", "Penukonda Jn", "Penukonda"], ["SSP", "Sri Sathya Sai Prasanthi Nilayam", "Puttaparthi"], ["CHE", "Srikakulam", "Srikakulam"], ["TDD", "Tadepalligudem", "Tadepalligudem"], ["TAD", "Tadipatri", "Tadipatri"], ["TNKU", "Tanuku", "Tanuku"], ["TUNI", "Tuni", "Tuni"], ["HSU", "Hindupur", "Hindupur"]
  ]),
  ...S("Maharashtra", [
    ["CSMT", "Mumbai CSMT", "Mumbai"], ["LTT", "Lokmanya Tilak Terminus", "Mumbai"], ["DR", "Dadar", "Mumbai"],
    ["MMCT", "Mumbai Central", "Mumbai"], ["BDTS", "Bandra Terminus", "Mumbai"], ["BVI", "Borivali", "Mumbai"],
    ["TNA", "Thane", "Thane"], ["PNVL", "Panvel", "Panvel"], ["KYN", "Kalyan Jn", "Kalyan"], ["LNL", "Lonavala", "Lonavala"],
    ["PUNE", "Pune Jn", "Pune"], ["SVJR", "Shivajinagar", "Pune"], ["DD", "Daund Jn", "Daund"], ["SUR", "Solapur", "Solapur"],
    ["NGP", "Nagpur Jn", "Nagpur"], ["NK", "Nashik Road", "Nashik"], ["MMR", "Manmad Jn", "Manmad"], ["BSL", "Bhusaval Jn", "Bhusaval"],
    ["JL", "Jalgaon Jn", "Jalgaon"], ["AWB", "Chhatrapati Sambhajinagar", "Chhatrapati Sambhajinagar"], ["NED", "Hazur Sahib Nanded", "Nanded"],
    ["KOP", "Kolhapur CSMT", "Kolhapur"], ["MRJ", "Miraj Jn", "Miraj"], ["SNSI", "Sainagar Shirdi", "Shirdi"],
    ["AK", "Akola Jn", "Akola"], ["BD", "Badnera Jn", "Amravati"], ["WR", "Wardha Jn", "Wardha"], ["RN", "Ratnagiri", "Ratnagiri"],
    ["LUR", "Latur", "Latur"], ["ANG", "Ahilyanagar", "Ahilyanagar"], ["PBN", "Parbhani Jn", "Parbhani"], ["CD", "Chandrapur", "Chandrapur"],
    // Konkan coast
    ["SWV", "Sawantwadi Road", "Sawantwadi"], ["KUDL", "Kudal", "Kudal"], ["SNDD", "Sindhudurg", "Sindhudurg"], ["KKW", "Kankavali", "Kankavali"],
    ["RAJP", "Rajapur Road", "Rajapur"], ["CHI", "Chiplun", "Chiplun"], ["KHED", "Khed", "Khed"], ["MNI", "Mangaon", "Mangaon"], ["ROHA", "Roha", "Roha"],
    // Added from the Surya stations report
    ["ADVI", "Adas Road", "Amravati"], ["AMI", "Amravati", "Amravati"], ["ADH", "Andheri", "Mumbai"], ["BPQ2", "Ballarpur (Balharshah)", "Chandrapur"], ["BSHI", "Barshi Town", "Barshi"], ["BAP", "Belapur", "Shrirampur"], ["BRD", "Bhandara Road", "Bhandara"], ["BHI", "Bhiwandi Road", "Bhiwandi"], ["CSN", "Chalisgaon Jn", "Chalisgaon"], ["CCH", "Chinchwad", "Pune"], ["CCG", "Churchgate", "Mumbai"], ["DRD", "Dahanu Road", "Dahanu"], ["DMN", "Dhamangaon", "Amravati"], ["DDI", "Dondaicha", "Dondaicha"], ["GHV", "Ghatkopar", "Mumbai"], ["G", "Gondia Jn", "Gondia"], ["HDP", "Hadapsar", "Pune"], ["HNL", "Hingoli Deccan", "Hingoli"], ["IGP", "Igatpuri", "Igatpuri"], ["J", "Jalna", "Jalna"], ["KRD", "Karad", "Karad"], ["KJT", "Karjat", "Karjat"], ["KPG", "Kopargaon", "Kopargaon"], ["KWV", "Kurduwadi Jn", "Kurduwadi"], ["KRLA", "Kurla Jn", "Mumbai"], ["LS", "Lasalgaon", "Nashik"], ["MKU", "Malkapur", "Malkapur"], ["NDB", "Nandurbar", "Nandurbar"], ["PLG", "Palghar", "Palghar"], ["PAU", "Purna Jn", "Purna"], ["SLI", "Sangli", "Sangli"], ["STR", "Satara", "Satara"], ["SEGM", "Sevagram Jn", "Wardha"], ["SEG", "Shegaon", "Shegaon"], ["TMR", "Tumsar Road", "Bhandara"], ["BSR", "Vasai Road", "Vasai"]
  ]),
  ...S("Goa", [["MAO", "Madgaon Jn", "Margao"], ["VSG", "Vasco da Gama", "Vasco da Gama"], ["THVM", "Thivim", "Thivim"], ["KRMI", "Karmali", "Panaji"], ["CNO", "Canacona", "Canacona"], ["PERN", "Pernem", "Pernem"]]),
  ...S("Gujarat", [
    ["ADI", "Ahmedabad Jn", "Ahmedabad"], ["SBIB", "Sabarmati BG", "Ahmedabad"], ["BRC", "Vadodara Jn", "Vadodara"], ["ST", "Surat", "Surat"],
    ["UDN", "Udhna Jn", "Surat"], ["BH", "Bharuch Jn", "Bharuch"], ["BL", "Valsad", "Valsad"], ["VAPI", "Vapi", "Vapi"],
    ["RJT", "Rajkot Jn", "Rajkot"], ["JAM", "Jamnagar", "Jamnagar"], ["BVC", "Bhavnagar Terminus", "Bhavnagar"],
    ["GIMB", "Gandhidham BG", "Gandhidham"], ["BHUJ", "Bhuj", "Bhuj"], ["ANND", "Anand Jn", "Anand"], ["DWK", "Dwarka", "Dwarka"],
    ["GNC", "Gandhinagar Capital", "Gandhinagar"], ["PNU", "Palanpur Jn", "Palanpur"], ["VRL", "Veraval", "Veraval"],
    // Added from the Surya stations report
    ["AML", "Amreli", "Amreli"], ["AKV", "Ankleshwar Jn", "Ankleshwar"], ["BLDI", "Bhildi Jn", "Banaskantha"], ["BTD", "Botad Jn", "Botad"], ["DHD", "Dahod", "Dahod"], ["GDA", "Godhra Jn", "Godhra"], ["JND", "Junagadh Jn", "Junagadh"], ["KHD", "Khedbrahma", "Khedbrahma"], ["MSH", "Mahesana Jn", "Mehsana"], ["MVI", "Morbi", "Morbi"], ["ND", "Nadiad Jn", "Nadiad"], ["NVS", "Navsari", "Navsari"], ["OKHA", "Okha", "Okha"], ["PTN", "Patan", "Patan"], ["PBR", "Porbandar", "Porbandar"], ["PRTN", "Pratapnagar", "Vadodara"], ["SIOB", "Samakhiali Jn", "Kutch"], ["SOJN", "Sihor Jn", "Bhavnagar"], ["SUNR", "Surendranagar Jn", "Surendranagar"], ["WKR", "Wankaner Jn", "Wankaner"]
  ]),
  ...S("Rajasthan", [
    ["JP", "Jaipur Jn", "Jaipur"], ["GADJ", "Gandhinagar Jaipur", "Jaipur"], ["AII", "Ajmer Jn", "Ajmer"], ["JU", "Jodhpur Jn", "Jodhpur"],
    ["UDZ", "Udaipur City", "Udaipur"], ["KOTA", "Kota Jn", "Kota"], ["BKN", "Bikaner Jn", "Bikaner"], ["AWR", "Alwar Jn", "Alwar"],
    ["ABR", "Abu Road", "Abu Road"], ["SWM", "Sawai Madhopur", "Sawai Madhopur"], ["JSM", "Jaisalmer", "Jaisalmer"], ["BHL", "Bhilwara", "Bhilwara"],
    ["COR", "Chittaurgarh Jn", "Chittorgarh"], ["BTE", "Bharatpur Jn", "Bharatpur"],
    // Added from the Surya stations report
    ["BKI", "Bandikui Jn", "Bandikui"], ["BER", "Beawar", "Beawar"], ["BGKT", "Bhagat Ki Kothi", "Jodhpur"], ["CNA", "Chanderiya", "Chittorgarh"], ["CUR", "Churu Jn", "Churu"], ["DO", "Dausa", "Dausa"], ["FA", "Falna", "Falna"], ["GGC", "Gangapur City", "Gangapur City"], ["HMH", "Hanumangarh Jn", "Hanumangarh"], ["KSG", "Kishangarh", "Kishangarh"], ["LUNI", "Luni Jn", "Jodhpur"], ["MJ", "Marwar Jn", "Marwar Junction"], ["MVJ", "Mavli Jn", "Udaipur"], ["MTD", "Merta Road Jn", "Merta Road"], ["NGO", "Nagaur", "Nagaur"], ["PMY", "Pali Marwar", "Pali"], ["FL", "Phulera Jn", "Phulera"], ["RMA", "Ramganj Mandi Jn", "Ramganj Mandi"], ["SDLP", "Sadulpur Jn", "Sadulpur"], ["SGNR", "Shri Ganganagar", "Sri Ganganagar"], ["SIKR", "Sikar Jn", "Sikar"], ["SOG", "Suratgarh Jn", "Suratgarh"]
  ]),
  ...S("Delhi", [
    ["NDLS", "New Delhi", "Delhi"], ["NZM", "Hazrat Nizamuddin", "Delhi"], ["DLI", "Old Delhi Jn", "Delhi"],
    ["ANVT", "Anand Vihar Terminal", "Delhi"], ["DEE", "Delhi Sarai Rohilla", "Delhi"], ["DEC", "Delhi Cantt", "Delhi"],
  ]),
  ...S("Haryana", [["GGN", "Gurugram", "Gurugram"], ["FDB", "Faridabad", "Faridabad"], ["PNP", "Panipat Jn", "Panipat"], ["UMB", "Ambala Cantt Jn", "Ambala"], ["KKDE", "Kurukshetra Jn", "Kurukshetra"], ["ROK", "Rohtak Jn", "Rohtak"], ["HSR", "Hisar Jn", "Hisar"], ["REWARI", "Rewari Jn", "Rewari"],
    // Added from the Surya stations report
    ["UMB2", "Ambala City", "Ambala"], ["GZB2", "Bahadurgarh", "Bahadurgarh"], ["BNW", "Bhiwani Jn", "Bhiwani"], ["JHL", "Jakhal Jn", "Fatehabad"], ["JIND", "Jind Jn", "Jind"], ["KRL", "Karnal", "Karnal"], ["BWN2", "Palwal", "Palwal"], ["SSA", "Sirsa", "Sirsa"], ["SNP", "Sonipat Jn", "Sonipat"]
  ]),
  ...S("Punjab", [["ASR", "Amritsar Jn", "Amritsar"], ["LDH", "Ludhiana Jn", "Ludhiana"], ["JUC", "Jalandhar City", "Jalandhar"], ["PTA", "Patiala", "Patiala"], ["BTI", "Bathinda Jn", "Bathinda"], ["PTK", "Pathankot Jn", "Pathankot"],
    // Added from the Surya stations report
    ["BEAS", "Beas Jn", "Amritsar"], ["FZR", "Firozpur Cantt Jn", "Firozpur"], ["MSZ", "Mansa", "Mansa"], ["MOGA", "Moga", "Moga"], ["NLDM", "Nangal Dam", "Rupnagar"], ["BPL2", "Pathankot Cantt", "Pathankot"], ["PGW", "Phagwara Jn", "Phagwara"], ["RPJ", "Rajpura Jn", "Patiala"], ["SAG", "Sangrur", "Sangrur"], ["SIR", "Sirhind Jn", "Fatehgarh Sahib"]
  ]),
  ...S("Chandigarh", [["CDG", "Chandigarh", "Chandigarh"]]),
  ...S("Himachal Pradesh", [["SML", "Shimla", "Shimla"], ["KLK", "Kalka", "Kalka"], ["UHL", "Amb Andaura", "Una"]]),
  ...S("Jammu and Kashmir", [["JAT", "Jammu Tawi", "Jammu"], ["SVDK", "Shri Mata Vaishno Devi Katra", "Katra"], ["SINA", "Srinagar", "Srinagar"], ["UHP", "Udhampur", "Udhampur"],
    // Added from the Surya stations report
    ["BAHL", "Banihal", "Banihal"], ["BAR", "Baramulla", "Baramulla"], ["JAT2", "Kathua", "Kathua"], ["QAZ", "Qazigund", "Anantnag"]
  ]),
  ...S("Uttarakhand", [["DDN", "Dehradun", "Dehradun"], ["HW", "Haridwar Jn", "Haridwar"], ["RKSH", "Yog Nagari Rishikesh", "Rishikesh"], ["KGM", "Kathgodam", "Haldwani"], ["RK", "Roorkee", "Roorkee"],
    // Added from the Surya stations report
    ["KPV", "Kashipur Jn", "Kashipur"], ["KOTD", "Kotdwar", "Kotdwar"], ["LDY", "Lalkuan Jn", "Nainital"], ["RMX", "Rudrapur City", "Rudrapur"], ["RMR", "Ramnagar", "Ramnagar"]
  ]),
  ...S("Uttar Pradesh", [
    ["LKO", "Lucknow Charbagh", "Lucknow"], ["LJN", "Lucknow Jn", "Lucknow"], ["CNB", "Kanpur Central", "Kanpur"],
    ["PRYJ", "Prayagraj Jn", "Prayagraj"], ["BSB", "Varanasi Jn", "Varanasi"], ["BSBS", "Banaras", "Varanasi"],
    ["DDU", "Pt Deen Dayal Upadhyaya Jn", "Chandauli"], ["AGC", "Agra Cantt", "Agra"], ["AF", "Agra Fort", "Agra"],
    ["MTJ", "Mathura Jn", "Mathura"], ["VGLJ", "Virangana Lakshmibai Jhansi Jn", "Jhansi"], ["GKP", "Gorakhpur Jn", "Gorakhpur"],
    ["BE", "Bareilly", "Bareilly"], ["MB", "Moradabad", "Moradabad"], ["ALJN", "Aligarh Jn", "Aligarh"], ["GZB", "Ghaziabad", "Ghaziabad"],
    ["MTC", "Meerut City", "Meerut"], ["AY", "Ayodhya Dham Jn", "Ayodhya"], ["ETW", "Etawah Jn", "Etawah"], ["SRE", "Saharanpur Jn", "Saharanpur"],
    ["GD", "Gonda Jn", "Gonda"], ["BUI", "Ballia", "Ballia"],
    // Added from the Surya stations report
    ["AMH", "Azamgarh", "Azamgarh"], ["BNZ", "Badshahnagar", "Lucknow"], ["BRK", "Bahraich", "Bahraich"], ["BNDA", "Banda Jn", "Banda"], ["BZM2", "Barabanki Jn", "Barabanki"], ["BST", "Basti", "Basti"], ["BJO", "Bijnor", "Bijnor"], ["CH", "Chandausi Jn", "Chandausi"], ["CKTD", "Chitrakootdham Karwi", "Chitrakoot"], ["CAR", "Chunar Jn", "Chunar"], ["DEOS", "Deoria Sadar", "Deoria"], ["FBD", "Farrukhabad Jn", "Farrukhabad"], ["FZD", "Firozabad", "Firozabad"], ["GTNR", "Gomti Nagar", "Lucknow"], ["HPU", "Hapur Jn", "Hapur"], ["HR", "Hardoi", "Hardoi"], ["JOP", "Jaunpur City", "Jaunpur"], ["JNU", "Jaunpur Jn", "Jaunpur"], ["KJN", "Kannauj", "Kannauj"], ["CPJ", "Kaptanganj Jn", "Kushinagar"], ["KLD", "Khalilabad", "Sant Kabir Nagar"], ["LMP", "Lakhimpur", "Lakhimpur Kheri"], ["LAR", "Lalitpur Jn", "Lalitpur"], ["MBDP", "Maa Belha Devi Dham Pratapgarh", "Pratapgarh"], ["MAU", "Mau Jn", "Mau"], ["MZP", "Mirzapur", "Mirzapur"], ["MOZ", "Modinagar", "Ghaziabad"], ["MZN", "Muzaffarnagar", "Muzaffarnagar"], ["NBD", "Najibabad Jn", "Najibabad"], ["ORAI", "Orai", "Jalaun"], ["PBE", "Pilibhit Jn", "Pilibhit"], ["RBL", "Rae Bareli Jn", "Raebareli"], ["RMU", "Rampur Jn", "Rampur"], ["SPN", "Shahjahanpur", "Shahjahanpur"], ["STP", "Sitapur Jn", "Sitapur"], ["SNK", "Sonbhadra (Chopan)", "Sonbhadra"], ["SLN", "Sultanpur Jn", "Sultanpur"], ["TDL", "Tundla Jn", "Tundla"], ["ON", "Unnao Jn", "Unnao"]
  ]),
  ...S("Madhya Pradesh", [
    ["BPL", "Bhopal Jn", "Bhopal"], ["RKMP", "Rani Kamalapati", "Bhopal"], ["ET", "Itarsi Jn", "Itarsi"], ["INDB", "Indore Jn", "Indore"],
    ["UJN", "Ujjain Jn", "Ujjain"], ["JBP", "Jabalpur Jn", "Jabalpur"], ["GWL", "Gwalior Jn", "Gwalior"], ["RTM", "Ratlam Jn", "Ratlam"],
    ["KTE", "Katni Jn", "Katni"], ["STA", "Satna Jn", "Satna"], ["BINA", "Bina Jn", "Bina"], ["KNW", "Khandwa Jn", "Khandwa"],
    ["SGO", "Saugor", "Sagar"], ["REWA", "Rewa", "Rewa"],
    // Added from the Surya stations report
    ["APR", "Anuppur Jn", "Anuppur"], ["BZU", "Betul", "Betul"], ["CWA", "Chhindwara Jn", "Chhindwara"], ["DMO", "Damoh", "Damoh"], ["DWX", "Dewas Jn", "Dewas"], ["DADN", "Dr Ambedkar Nagar (Mhow)", "Indore"], ["GUNA", "Guna Jn", "Guna"], ["KURJ", "Khajuraho Jn", "Khajuraho"], ["KMZ", "Katni Murwara", "Katni"], ["MYR", "Maihar", "Maihar"], ["MDS", "Mandsaur", "Mandsaur"], ["MKP", "Manikpur Jn", "Chitrakoot"], ["MRA", "Morena", "Morena"], ["NAD", "Nagda Jn", "Nagda"], ["NDPM", "Narmadapuram", "Narmadapuram"], ["NU", "Narsinghpur", "Narsinghpur"], ["NMH", "Neemuch", "Neemuch"], ["PPI", "Pipariya", "Pipariya"], ["BHS", "Sanchi", "Sanchi"], ["SHRN", "Sehore", "Sehore"], ["SDL", "Shahdol", "Shahdol"], ["SVPI", "Shivpuri", "Shivpuri"], ["SGRL", "Singrauli", "Singrauli"], ["VGL", "Vidisha", "Vidisha"]
  ]),
  ...S("Chhattisgarh", [["R", "Raipur Jn", "Raipur"], ["BSP", "Bilaspur Jn", "Bilaspur"], ["DURG", "Durg Jn", "Durg"], ["RIG", "Raigarh", "Raigarh"],
    // Added from the Surya stations report
    ["ABKP", "Ambikapur", "Ambikapur"], ["BHT", "Bhatapara", "Baloda Bazar"], ["BPHB", "Bhilai Power House", "Bhilai"], ["CPH", "Champa Jn", "Champa"], ["DGG", "Dongargarh", "Rajnandgaon"], ["JDL", "Jagdalpur", "Jagdalpur"], ["KRBA", "Korba", "Korba"], ["MHD", "Mahasamund", "Mahasamund"], ["PND", "Pendra Road", "Gaurela"], ["RJN", "Rajnandgaon", "Rajnandgaon"], ["USL", "Uslapur", "Bilaspur"]
  ]),
  ...S("Bihar", [
    ["PNBE", "Patna Jn", "Patna"], ["RJPB", "Rajendra Nagar Bihar", "Patna"], ["DNR", "Danapur", "Patna"], ["GAYA", "Gaya Jn", "Gaya"],
    ["MFP", "Muzaffarpur Jn", "Muzaffarpur"], ["DBG", "Darbhanga Jn", "Darbhanga"], ["BGP", "Bhagalpur", "Bhagalpur"], ["BJU", "Barauni Jn", "Barauni"],
    ["SPJ", "Samastipur Jn", "Samastipur"], ["ARA", "Ara Jn", "Arrah"], ["CPR", "Chhapra Jn", "Chhapra"],
    // Added from the Surya stations report
    ["AUBR", "Anugraha Narayan Road", "Aurangabad"], ["BKP", "Bakhtiyarpur Jn", "Patna"], ["BMKI", "Bapudham Motihari", "Motihari"], ["BGS", "Begusarai", "Begusarai"], ["BTH", "Bettiah", "Bettiah"], ["BEHS", "Bihar Sharif", "Nalanda"], ["BXR", "Buxar", "Buxar"], ["DOS", "Dehri On Sone", "Dehri"], ["HJP", "Hajipur Jn", "Hajipur"], ["JMU", "Jamui", "Jamui"], ["JYG", "Jaynagar", "Madhubani"], ["KIR", "Katihar Jn", "Katihar"], ["KGG2", "Khagaria Jn", "Khagaria"], ["KNE", "Kishanganj", "Kishanganj"], ["KIUL", "Kiul Jn", "Lakhisarai"], ["MBI", "Madhubani", "Madhubani"], ["MKA", "Mokama Jn", "Mokama"], ["NNA", "Naugachia", "Bhagalpur"], ["PPTA", "Patliputra Jn", "Patna"], ["PRNA", "Purnia Jn", "Purnia"], ["RGD", "Rajgir", "Nalanda"], ["RXL", "Raxaul Jn", "Raxaul"], ["SHC", "Saharsa Jn", "Saharsa"], ["SSM", "Sasaram Jn", "Sasaram"], ["SMI", "Sitamarhi Jn", "Sitamarhi"], ["SV", "Siwan Jn", "Siwan"], ["SEE", "Sonpur Jn", "Sonpur"]
  ]),
  ...S("Jharkhand", [["RNC", "Ranchi", "Ranchi"], ["HTE", "Hatia", "Ranchi"], ["TATA", "Tatanagar Jn", "Jamshedpur"], ["DHN", "Dhanbad Jn", "Dhanbad"], ["BKSC", "Bokaro Steel City", "Bokaro"], ["JSME", "Jasidih Jn", "Deoghar"],
    // Added from the Surya stations report
    ["BRWD", "Barwadih Jn", "Latehar"], ["CBSA", "Chaibasa", "Chaibasa"], ["CKP", "Chakradharpur", "Chakradharpur"], ["DTO", "Daltonganj", "Palamu"], ["DGHR", "Deoghar", "Deoghar"], ["DUMK", "Dumka", "Dumka"], ["GHD", "Garhwa Road Jn", "Garhwa"], ["GTS", "Ghatsila", "Ghatsila"], ["GRD", "Giridih", "Giridih"], ["KQR", "Koderma Jn", "Koderma"], ["MURI", "Muri Jn", "Ranchi"], ["GMO", "NSCB Gomoh Jn", "Dhanbad"], ["PKR", "Pakur", "Pakur"], ["PNME", "Parasnath", "Giridih"], ["SBG", "Sahibganj Jn", "Sahibganj"]
  ]),
  ...S("West Bengal", [
    ["HWH", "Howrah Jn", "Kolkata"], ["SDAH", "Sealdah", "Kolkata"], ["KOAA", "Kolkata", "Kolkata"], ["SRC", "Santragachi Jn", "Kolkata"],
    ["SHM", "Shalimar", "Kolkata"], ["NJP", "New Jalpaiguri", "Siliguri"], ["ASN", "Asansol Jn", "Asansol"], ["DGR", "Durgapur", "Durgapur"],
    ["KGP", "Kharagpur Jn", "Kharagpur"], ["BWN", "Barddhaman Jn", "Bardhaman"], ["MLDT", "Malda Town", "Malda"], ["NCB", "New Cooch Behar", "Cooch Behar"],
    // Added from the Surya stations report
    ["ADRA", "Adra Jn", "Purulia"], ["APDJ", "Alipurduar Jn", "Alipurduar"], ["AND", "Andal Jn", "Paschim Bardhaman"], ["AZ", "Azimganj Jn", "Murshidabad"], ["BDC", "Bandel Jn", "Hooghly"], ["BQA", "Bankura Jn", "Bankura"], ["BHB", "Berhampore Court", "Murshidabad"], ["BHP", "Bolpur Shantiniketan", "Bolpur"], ["DJ", "Darjeeling", "Darjeeling"], ["DGHA", "Digha", "Digha"], ["HLZ", "Haldia", "Haldia"], ["JPE", "Jalpaiguri Road", "Jalpaiguri"], ["KYN2", "Kalyani", "Nadia"], ["KNJ", "Krishnanagar City Jn", "Krishnanagar"], ["KGN", "Kurseong", "Darjeeling"], ["MDN", "Midnapore", "Medinipur"], ["NOQ", "New Alipurduar", "Alipurduar"], ["NFK", "New Farakka Jn", "Murshidabad"], ["PRR", "Purulia Jn", "Purulia"], ["RPH", "Rampurhat Jn", "Rampurhat"], ["RNG", "Raniganj", "Asansol"], ["SGUJ", "Siliguri Jn", "Siliguri"], ["SIU", "Siuri", "Siuri"], ["JGM", "Jhargram", "Jhargram"]
  ]),
  ...S("Odisha", [
    ["BBS", "Bhubaneswar", "Bhubaneswar"], ["PURI", "Puri", "Puri"], ["CTC", "Cuttack", "Cuttack"], ["BAM", "Brahmapur", "Berhampur"],
    ["SBP", "Sambalpur", "Sambalpur"], ["ROU", "Rourkela", "Rourkela"], ["BLS", "Balasore", "Balasore"], ["KUR", "Khurda Road Jn", "Khurda"],
    ["JSG", "Jharsuguda Jn", "Jharsuguda"],
    // Added from the Surya stations report
    ["ANGL", "Angul", "Angul"], ["BLGR", "Balangir", "Balangir"], ["BALU", "Balugaon", "Balugaon"], ["BRGA", "Bargarh Road", "Bargarh"], ["BARI", "Baripada", "Baripada"], ["BHC", "Bhadrak", "Bhadrak"], ["CAP", "Chatrapur", "Chatrapur"], ["DNKL", "Dhenkanal", "Dhenkanal"], ["JJKR", "Jajpur Keonjhar Road", "Jajpur"], ["KDP2", "Kendujhargarh", "Keonjhar"], ["KRPU", "Koraput Jn", "Koraput"], ["PDRD", "Paradeep", "Paradeep"], ["RGDA", "Rayagada", "Rayagada"], ["SBPY", "Sambalpur City", "Sambalpur"], ["TLHD", "Talcher", "Talcher"], ["TIG", "Titlagarh Jn", "Titlagarh"]
  ]),
  ...S("Assam", [["GHY", "Guwahati", "Guwahati"], ["KYQ", "Kamakhya", "Guwahati"], ["DBRG", "Dibrugarh", "Dibrugarh"], ["SCL", "Silchar", "Silchar"], ["NGC", "New Bongaigaon", "Bongaigaon"], ["LMG", "Lumding Jn", "Lumding"], ["FKG", "Furkating Jn", "Golaghat"],
    // Added from the Surya stations report
    ["BPB", "Badarpur Jn", "Karimganj"], ["BPRD", "Barpeta Road", "Barpeta"], ["CPK", "Chaparmukh Jn", "Nagaon"], ["DPU", "Diphu", "Karbi Anglong"], ["GLPT", "Goalpara Town", "Goalpara"], ["HJI", "Hojai", "Hojai"], ["JTTN", "Jorhat Town", "Jorhat"], ["KXJ", "Karimganj Jn", "Karimganj"], ["KOJ", "Kokrajhar", "Kokrajhar"], ["MXN", "Mariani Jn", "Jorhat"], ["MZS", "Murkongselek", "Dhemaji"], ["NTSK", "New Tinsukia Jn", "Tinsukia"], ["NLP", "North Lakhimpur", "Lakhimpur"], ["RNY", "Rangiya Jn", "Kamrup"], ["SLGR", "Simaluguri Jn", "Sivasagar"], ["TSK", "Tinsukia Jn", "Tinsukia"]
  ]),
  ...S("Tripura", [["AGTL", "Agartala", "Agartala"],
    // Added from the Surya stations report
    ["DMR", "Dharmanagar", "Dharmanagar"], ["SBRM", "Sabroom", "Sabroom"], ["UDPU", "Udaipur (Tripura)", "Udaipur"]
  ]),
  ...S("Nagaland", [["DMV", "Dimapur", "Dimapur"]]),
  ...S("Arunachal Pradesh", [["NHLN", "Naharlagun", "Itanagar"]]),
  ...S("Mizoram", [["BHRI", "Bairabi", "Bairabi"]]),
  ...S("Manipur", [["JRBM", "Jiribam", "Jiribam"]]),
  ...S("Meghalaya", [["MEND", "Mendipathar", "Mendipathar"]]),
  ...S("Sikkim", [["RNPR", "Rangpo", "Rangpo"]]),
  ...S("Puducherry", [["PDY", "Puducherry", "Puducherry"]]),
  ...MINOR_STATIONS,
  ...HALTS,
  ...SUBSTATIONS,
];

const BUILT_IN = new Set(STATIONS.map((s) => s.code));
const BY_CODE = new Map(STATIONS.map((s) => [s.code, s]));

/** True for stations that ship with the app (they can't be edited or replaced by admin-added stations). */
export function isBuiltInStation(code: string): boolean {
  return BUILT_IN.has(code.toUpperCase());
}

/**
 * Replaces the admin-added stations known to this process. Built-in stations always win on a code clash.
 * STATIONS is updated in place so every importer sees the same list.
 */
export function setCustomStations(list: Station[]): void {
  for (let i = STATIONS.length - 1; i >= 0; i--) if (STATIONS[i]!.custom) STATIONS.splice(i, 1);
  for (const code of [...BY_CODE.keys()]) if (!BUILT_IN.has(code)) BY_CODE.delete(code);
  for (const raw of list) {
    const code = raw.code.toUpperCase();
    if (BUILT_IN.has(code) || BY_CODE.has(code)) continue;
    const st: Station = { ...raw, code, custom: true };
    STATIONS.push(st);
    BY_CODE.set(code, st);
  }
}

export function getStation(code: string): Station | undefined {
  return BY_CODE.get(code.toUpperCase());
}

export function stationLabel(code: string): string {
  const s = getStation(code);
  return s ? `${s.name} (${s.code})` : code;
}

/** Other names people search a station by (old names and common spellings), lower case. */
const STATION_ALIASES: Record<string, string[]> = {
  KLBG: ["gulbarga", "kalburgi", "kalburagi", "gulburga"],
  MAQ: ["mangalore central", "manglore central", "mangaluru", "mangalore", "manglore"],
  MAJN: ["mangalore junction", "manglore junction", "mangaluru junction", "mangalore jn", "manglore jn"],
  SBC: ["bangalore", "bengaluru", "ksr bangalore", "bangalore city"],
  YPR: ["bangalore", "yeshwanthpur", "yeshwantpur", "yesvanthpur"],
  SMVB: ["bangalore", "smvt bangalore"],
  MYS: ["mysore", "mysuru junction", "mysore junction"],
  PANP: ["pandavpura"],
};

/** Case-insensitive autocomplete across code, name, city and other names; the main city station ranks first. */
export function searchStations(query: string, limit = 8): Station[] {
  const q = query.trim().toLowerCase();
  if (!q) return STATIONS.slice(0, limit);
  const scored = STATIONS.map((s, i) => {
    const code = s.code.toLowerCase();
    const name = s.name.toLowerCase();
    const city = s.city.toLowerCase();
    let score = 0;
    if (code === q) score = 100;
    else if (name.startsWith(q)) score = 75;
    else if (city.startsWith(q)) score = 70;
    else if (STATION_ALIASES[s.code]?.some((x) => x.startsWith(q))) score = 70;
    else if (code.startsWith(q)) score = 65;
    else if (name.includes(q) || city.includes(q) || STATION_ALIASES[s.code]?.some((x) => x.includes(q))) score = 30;
    return { s, score, i };
  }).filter((x) => x.score > 0);
  // Ties keep dataset order, which lists each city's principal station first.
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  return scored.slice(0, limit).map((x) => x.s);
}
