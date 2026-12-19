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
}

type Row = [code: string, name: string, city: string];
const S = (state: string, rows: Row[]): Station[] => rows.map(([code, name, city]) => ({ code, name, city, state }));

export const STATIONS: Station[] = [
  ...S("Karnataka", [
    ["SBC", "KSR Bengaluru City Jn", "Bengaluru"], ["YPR", "Yesvantpur Jn", "Bengaluru"], ["SMVB", "SMVT Bengaluru", "Bengaluru"],
    ["KJM", "Krishnarajapuram", "Bengaluru"], ["BNC", "Bengaluru Cantonment", "Bengaluru"], ["BAND", "Banaswadi", "Bengaluru"],
    ["KGI", "Kengeri", "Bengaluru"], ["MYA", "Mandya", "Mandya"], ["MYS", "Mysuru Jn", "Mysuru"], ["TK", "Tumakuru", "Tumakuru"],
    ["ASK", "Arsikere Jn", "Arsikere"], ["HAS", "Hassan Jn", "Hassan"], ["SKLR", "Sakleshpur", "Sakleshpur"],
    ["MAQ", "Mangaluru Central", "Mangaluru"], ["MAJN", "Mangaluru Jn", "Mangaluru"], ["UD", "Udupi", "Udupi"],
    ["DVG", "Davangere", "Davangere"], ["UBL", "SSS Hubballi Jn", "Hubballi"], ["DWR", "Dharwad", "Dharwad"],
    ["BGM", "Belagavi", "Belagavi"], ["KLBG", "Kalaburagi", "Kalaburagi"], ["WADI", "Wadi Jn", "Wadi"],
    ["BWT", "Bangarapet Jn", "Bangarapet"], ["BAY", "Ballari Jn", "Ballari"], ["HPT", "Hosapete Jn", "Hosapete"],
    ["SMET", "Shivamogga Town", "Shivamogga"], ["BJP", "Vijayapura", "Vijayapura"], ["GDG", "Gadag Jn", "Gadag"],
    ["BIDR", "Bidar", "Bidar"], ["RNR", "Ranibennur", "Ranibennur"], ["CTA", "Chitradurga", "Chitradurga"],
    // Coastal Karnataka (Konkan Railway)
    ["SL", "Surathkal", "Surathkal"], ["MULK", "Mulki", "Mulki"], ["PADD", "Padubidri", "Padubidri"], ["BKJ", "Barkur", "Barkur"],
    ["KUDA", "Kundapura", "Kundapura"], ["BYNR", "Byndoor Mookambika Road", "Byndoor"], ["BTJL", "Bhatkal", "Bhatkal"],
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
  ]),
  ...S("Kerala", [
    ["TVC", "Thiruvananthapuram Central", "Thiruvananthapuram"], ["QLN", "Kollam Jn", "Kollam"], ["KYJ", "Kayamkulam Jn", "Kayamkulam"],
    ["ALLP", "Alappuzha", "Alappuzha"], ["KTYM", "Kottayam", "Kottayam"], ["ERS", "Ernakulam Jn", "Kochi"],
    ["ERN", "Ernakulam Town", "Kochi"], ["AWY", "Aluva", "Aluva"], ["TCR", "Thrissur", "Thrissur"],
    ["SRR", "Shoranur Jn", "Shoranur"], ["PGT", "Palakkad Jn", "Palakkad"], ["CLT", "Kozhikode", "Kozhikode"],
    ["CAN", "Kannur", "Kannur"], ["KGQ", "Kasaragod", "Kasaragod"], ["TIR", "Tirur", "Tirur"], ["VAK", "Varkala Sivagiri", "Varkala"],
  ]),
  ...S("Telangana", [
    ["SC", "Secunderabad Jn", "Hyderabad"], ["HYB", "Hyderabad Deccan", "Hyderabad"], ["KCG", "Kacheguda", "Hyderabad"],
    ["LPI", "Lingampalli", "Hyderabad"], ["CHZ", "Charlapalli", "Hyderabad"], ["MBNR", "Mahbubnagar", "Mahbubnagar"],
    ["KZJ", "Kazipet Jn", "Warangal"], ["WL", "Warangal", "Warangal"], ["KMT", "Khammam", "Khammam"],
    ["NZB", "Nizamabad Jn", "Nizamabad"], ["KRMR", "Karimnagar", "Karimnagar"], ["BPQ", "Balharshah", "Balharshah"],
  ]),
  ...S("Andhra Pradesh", [
    ["BZA", "Vijayawada Jn", "Vijayawada"], ["VSKP", "Visakhapatnam", "Visakhapatnam"], ["RJY", "Rajahmundry", "Rajahmundry"],
    ["SLO", "Samalkot Jn", "Samalkot"], ["GNT", "Guntur Jn", "Guntur"], ["NLR", "Nellore", "Nellore"], ["OGL", "Ongole", "Ongole"],
    ["TPTY", "Tirupati", "Tirupati"], ["RU", "Renigunta Jn", "Renigunta"], ["GTL", "Guntakal Jn", "Guntakal"],
    ["KRNT", "Kurnool City", "Kurnool"], ["DMM", "Dharmavaram Jn", "Dharmavaram"], ["ATP", "Anantapur", "Anantapur"],
    ["KDP", "Kadapa", "Kadapa"], ["NDL", "Nandyal Jn", "Nandyal"], ["EE", "Eluru", "Eluru"], ["VZM", "Vizianagaram Jn", "Vizianagaram"],
    ["SKM", "Srikakulam Road", "Srikakulam"], ["TEL", "Tenali Jn", "Tenali"], ["CTO", "Chittoor", "Chittoor"],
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
  ]),
  ...S("Goa", [["MAO", "Madgaon Jn", "Margao"], ["VSG", "Vasco da Gama", "Vasco da Gama"], ["THVM", "Thivim", "Thivim"], ["KRMI", "Karmali", "Panaji"], ["CNO", "Canacona", "Canacona"], ["PERN", "Pernem", "Pernem"]]),
  ...S("Gujarat", [
    ["ADI", "Ahmedabad Jn", "Ahmedabad"], ["SBIB", "Sabarmati BG", "Ahmedabad"], ["BRC", "Vadodara Jn", "Vadodara"], ["ST", "Surat", "Surat"],
    ["UDN", "Udhna Jn", "Surat"], ["BH", "Bharuch Jn", "Bharuch"], ["BL", "Valsad", "Valsad"], ["VAPI", "Vapi", "Vapi"],
    ["RJT", "Rajkot Jn", "Rajkot"], ["JAM", "Jamnagar", "Jamnagar"], ["BVC", "Bhavnagar Terminus", "Bhavnagar"],
    ["GIMB", "Gandhidham BG", "Gandhidham"], ["BHUJ", "Bhuj", "Bhuj"], ["ANND", "Anand Jn", "Anand"], ["DWK", "Dwarka", "Dwarka"],
    ["GNC", "Gandhinagar Capital", "Gandhinagar"], ["PNU", "Palanpur Jn", "Palanpur"], ["VRL", "Veraval", "Veraval"],
  ]),
  ...S("Rajasthan", [
    ["JP", "Jaipur Jn", "Jaipur"], ["GADJ", "Gandhinagar Jaipur", "Jaipur"], ["AII", "Ajmer Jn", "Ajmer"], ["JU", "Jodhpur Jn", "Jodhpur"],
    ["UDZ", "Udaipur City", "Udaipur"], ["KOTA", "Kota Jn", "Kota"], ["BKN", "Bikaner Jn", "Bikaner"], ["AWR", "Alwar Jn", "Alwar"],
    ["ABR", "Abu Road", "Abu Road"], ["SWM", "Sawai Madhopur", "Sawai Madhopur"], ["JSM", "Jaisalmer", "Jaisalmer"], ["BHL", "Bhilwara", "Bhilwara"],
    ["COR", "Chittaurgarh Jn", "Chittorgarh"], ["BTE", "Bharatpur Jn", "Bharatpur"],
  ]),
  ...S("Delhi", [
    ["NDLS", "New Delhi", "Delhi"], ["NZM", "Hazrat Nizamuddin", "Delhi"], ["DLI", "Old Delhi Jn", "Delhi"],
    ["ANVT", "Anand Vihar Terminal", "Delhi"], ["DEE", "Delhi Sarai Rohilla", "Delhi"], ["DEC", "Delhi Cantt", "Delhi"],
  ]),
  ...S("Haryana", [["GGN", "Gurugram", "Gurugram"], ["FDB", "Faridabad", "Faridabad"], ["PNP", "Panipat Jn", "Panipat"], ["UMB", "Ambala Cantt Jn", "Ambala"], ["KKDE", "Kurukshetra Jn", "Kurukshetra"], ["ROK", "Rohtak Jn", "Rohtak"], ["HSR", "Hisar Jn", "Hisar"], ["REWARI", "Rewari Jn", "Rewari"]]),
  ...S("Punjab", [["ASR", "Amritsar Jn", "Amritsar"], ["LDH", "Ludhiana Jn", "Ludhiana"], ["JUC", "Jalandhar City", "Jalandhar"], ["PTA", "Patiala", "Patiala"], ["BTI", "Bathinda Jn", "Bathinda"], ["PTK", "Pathankot Jn", "Pathankot"]]),
  ...S("Chandigarh", [["CDG", "Chandigarh", "Chandigarh"]]),
  ...S("Himachal Pradesh", [["SML", "Shimla", "Shimla"], ["KLK", "Kalka", "Kalka"], ["UHL", "Amb Andaura", "Una"]]),
  ...S("Jammu and Kashmir", [["JAT", "Jammu Tawi", "Jammu"], ["SVDK", "Shri Mata Vaishno Devi Katra", "Katra"], ["SINA", "Srinagar", "Srinagar"], ["UHP", "Udhampur", "Udhampur"]]),
  ...S("Uttarakhand", [["DDN", "Dehradun", "Dehradun"], ["HW", "Haridwar Jn", "Haridwar"], ["RKSH", "Yog Nagari Rishikesh", "Rishikesh"], ["KGM", "Kathgodam", "Haldwani"], ["RK", "Roorkee", "Roorkee"]]),
  ...S("Uttar Pradesh", [
    ["LKO", "Lucknow Charbagh", "Lucknow"], ["LJN", "Lucknow Jn", "Lucknow"], ["CNB", "Kanpur Central", "Kanpur"],
    ["PRYJ", "Prayagraj Jn", "Prayagraj"], ["BSB", "Varanasi Jn", "Varanasi"], ["BSBS", "Banaras", "Varanasi"],
    ["DDU", "Pt Deen Dayal Upadhyaya Jn", "Chandauli"], ["AGC", "Agra Cantt", "Agra"], ["AF", "Agra Fort", "Agra"],
    ["MTJ", "Mathura Jn", "Mathura"], ["VGLJ", "Virangana Lakshmibai Jhansi Jn", "Jhansi"], ["GKP", "Gorakhpur Jn", "Gorakhpur"],
    ["BE", "Bareilly", "Bareilly"], ["MB", "Moradabad", "Moradabad"], ["ALJN", "Aligarh Jn", "Aligarh"], ["GZB", "Ghaziabad", "Ghaziabad"],
    ["MTC", "Meerut City", "Meerut"], ["AY", "Ayodhya Dham Jn", "Ayodhya"], ["ETW", "Etawah Jn", "Etawah"], ["SRE", "Saharanpur Jn", "Saharanpur"],
    ["GD", "Gonda Jn", "Gonda"], ["BUI", "Ballia", "Ballia"],
  ]),
  ...S("Madhya Pradesh", [
    ["BPL", "Bhopal Jn", "Bhopal"], ["RKMP", "Rani Kamalapati", "Bhopal"], ["ET", "Itarsi Jn", "Itarsi"], ["INDB", "Indore Jn", "Indore"],
    ["UJN", "Ujjain Jn", "Ujjain"], ["JBP", "Jabalpur Jn", "Jabalpur"], ["GWL", "Gwalior Jn", "Gwalior"], ["RTM", "Ratlam Jn", "Ratlam"],
    ["KTE", "Katni Jn", "Katni"], ["STA", "Satna Jn", "Satna"], ["BINA", "Bina Jn", "Bina"], ["KNW", "Khandwa Jn", "Khandwa"],
    ["SGO", "Saugor", "Sagar"], ["REWA", "Rewa", "Rewa"],
  ]),
  ...S("Chhattisgarh", [["R", "Raipur Jn", "Raipur"], ["BSP", "Bilaspur Jn", "Bilaspur"], ["DURG", "Durg Jn", "Durg"], ["RIG", "Raigarh", "Raigarh"]]),
  ...S("Bihar", [
    ["PNBE", "Patna Jn", "Patna"], ["RJPB", "Rajendra Nagar Bihar", "Patna"], ["DNR", "Danapur", "Patna"], ["GAYA", "Gaya Jn", "Gaya"],
    ["MFP", "Muzaffarpur Jn", "Muzaffarpur"], ["DBG", "Darbhanga Jn", "Darbhanga"], ["BGP", "Bhagalpur", "Bhagalpur"], ["BJU", "Barauni Jn", "Barauni"],
    ["SPJ", "Samastipur Jn", "Samastipur"], ["ARA", "Ara Jn", "Arrah"], ["CPR", "Chhapra Jn", "Chhapra"],
  ]),
  ...S("Jharkhand", [["RNC", "Ranchi", "Ranchi"], ["HTE", "Hatia", "Ranchi"], ["TATA", "Tatanagar Jn", "Jamshedpur"], ["DHN", "Dhanbad Jn", "Dhanbad"], ["BKSC", "Bokaro Steel City", "Bokaro"], ["JSME", "Jasidih Jn", "Deoghar"]]),
  ...S("West Bengal", [
    ["HWH", "Howrah Jn", "Kolkata"], ["SDAH", "Sealdah", "Kolkata"], ["KOAA", "Kolkata", "Kolkata"], ["SRC", "Santragachi Jn", "Kolkata"],
    ["SHM", "Shalimar", "Kolkata"], ["NJP", "New Jalpaiguri", "Siliguri"], ["ASN", "Asansol Jn", "Asansol"], ["DGR", "Durgapur", "Durgapur"],
    ["KGP", "Kharagpur Jn", "Kharagpur"], ["BWN", "Barddhaman Jn", "Bardhaman"], ["MLDT", "Malda Town", "Malda"], ["NCB", "New Cooch Behar", "Cooch Behar"],
  ]),
  ...S("Odisha", [
    ["BBS", "Bhubaneswar", "Bhubaneswar"], ["PURI", "Puri", "Puri"], ["CTC", "Cuttack", "Cuttack"], ["BAM", "Brahmapur", "Berhampur"],
    ["SBP", "Sambalpur", "Sambalpur"], ["ROU", "Rourkela", "Rourkela"], ["BLS", "Balasore", "Balasore"], ["KUR", "Khurda Road Jn", "Khurda"],
    ["JSG", "Jharsuguda Jn", "Jharsuguda"],
  ]),
  ...S("Assam", [["GHY", "Guwahati", "Guwahati"], ["KYQ", "Kamakhya", "Guwahati"], ["DBRG", "Dibrugarh", "Dibrugarh"], ["SCL", "Silchar", "Silchar"], ["NGC", "New Bongaigaon", "Bongaigaon"], ["LMG", "Lumding Jn", "Lumding"], ["FKG", "Furkating Jn", "Golaghat"]]),
  ...S("Tripura", [["AGTL", "Agartala", "Agartala"]]),
  ...S("Nagaland", [["DMV", "Dimapur", "Dimapur"]]),
  ...S("Arunachal Pradesh", [["NHLN", "Naharlagun", "Itanagar"]]),
  ...S("Puducherry", [["PDY", "Puducherry", "Puducherry"]]),
];

const BY_CODE = new Map(STATIONS.map((s) => [s.code, s]));

export function getStation(code: string): Station | undefined {
  return BY_CODE.get(code.toUpperCase());
}

export function stationLabel(code: string): string {
  const s = getStation(code);
  return s ? `${s.name} (${s.code})` : code;
}

/** Case-insensitive autocomplete across code, name and city; the main city station ranks first. */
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
    else if (code.startsWith(q)) score = 65;
    else if (name.includes(q) || city.includes(q)) score = 30;
    return { s, score, i };
  }).filter((x) => x.score > 0);
  // Ties keep dataset order, which lists each city's principal station first.
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  return scored.slice(0, limit).map((x) => x.s);
}
