import { BUS_TOWNS } from "./busRoutes";
/** Indian cities served by the Surya Travels bus network (demo inventory). */
export interface City {
  id: string;
  name: string;
  state: string;
}

export const CITIES: City[] = [
  { id: "bengaluru", name: "Bengaluru", state: "Karnataka" },
  { id: "mysuru", name: "Mysuru", state: "Karnataka" },
  { id: "mangaluru", name: "Mangaluru", state: "Karnataka" },
  { id: "hubballi", name: "Hubballi", state: "Karnataka" },
  { id: "belagavi", name: "Belagavi", state: "Karnataka" },
  { id: "davangere", name: "Davangere", state: "Karnataka" },
  { id: "udupi", name: "Udupi", state: "Karnataka" },
  { id: "madikeri", name: "Madikeri", state: "Karnataka" },
  { id: "chennai", name: "Chennai", state: "Tamil Nadu" },
  { id: "coimbatore", name: "Coimbatore", state: "Tamil Nadu" },
  { id: "madurai", name: "Madurai", state: "Tamil Nadu" },
  { id: "salem", name: "Salem", state: "Tamil Nadu" },
  { id: "ooty", name: "Ooty", state: "Tamil Nadu" },
  { id: "hyderabad", name: "Hyderabad", state: "Telangana" },
  { id: "vijayawada", name: "Vijayawada", state: "Andhra Pradesh" },
  { id: "tirupati", name: "Tirupati", state: "Andhra Pradesh" },
  { id: "visakhapatnam", name: "Visakhapatnam", state: "Andhra Pradesh" },
  { id: "kochi", name: "Kochi", state: "Kerala" },
  { id: "thiruvananthapuram", name: "Thiruvananthapuram", state: "Kerala" },
  { id: "mumbai", name: "Mumbai", state: "Maharashtra" },
  { id: "pune", name: "Pune", state: "Maharashtra" },
  { id: "nashik", name: "Nashik", state: "Maharashtra" },
  { id: "panaji", name: "Panaji (Goa)", state: "Goa" },
  { id: "delhi", name: "Delhi", state: "Delhi" },
  { id: "jaipur", name: "Jaipur", state: "Rajasthan" },
  { id: "agra", name: "Agra", state: "Uttar Pradesh" },
  { id: "chandigarh", name: "Chandigarh", state: "Chandigarh" },
  { id: "manali", name: "Manali", state: "Himachal Pradesh" },
];

// Towns Surya buses call at on the way are searchable too.
for (const t of BUS_TOWNS) if (!CITIES.some((c) => c.id === t.id)) CITIES.push(t);

const BY_ID = new Map(CITIES.map((c) => [c.id, c]));

export function getCity(id: string): City | undefined {
  return BY_ID.get(id);
}

export function searchCities(query: string, limit = 8): City[] {
  const q = query.trim().toLowerCase();
  if (!q) return CITIES.slice(0, limit);
  return CITIES.filter((c) => c.name.toLowerCase().includes(q) || c.state.toLowerCase().startsWith(q))
    .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)))
    .slice(0, limit);
}
