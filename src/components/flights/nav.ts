import { Building2, Globe2, Radar, Search, TicketCheck } from "lucide-react";
import { mark } from "@/i18n";

export const FLIGHT_NAV = [
  { to: "/flights", label: mark("Search Flights"), icon: Search, end: true },
  { to: "/flights/status", label: mark("Flight Status"), icon: TicketCheck, end: false },
  { to: "/flights/live", label: mark("Live Flight Tracker"), icon: Radar, end: false },
  { to: "/flights/airports", label: mark("Airports"), icon: Building2, end: false },
  { to: "/flights/international", label: mark("International Travel"), icon: Globe2, end: false },
];
