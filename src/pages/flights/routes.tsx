/** The flights section is loaded only when somebody opens it, so trains and buses stay as light as before. */
import { lazy, Suspense, type ComponentType } from "react";
import { Outlet, type RouteObject } from "react-router";
import { Spinner } from "@/components/common/ui";
import { NeedsLatest } from "@/components/update/UpdateNotice";
import { FlightsNav } from "@/components/flights/bits";

const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => {
  const C: ComponentType = lazy(() => load().then((m) => ({ default: m[name] as ComponentType })));
  return <Suspense fallback={<Spinner className="py-24" />}><C /></Suspense>;
};
const search = () => import("./SearchPages");
const booking = () => import("./BookingPages");
const tracking = () => import("./TrackingPages");
const info = () => import("./InfoPages");
const Shell = () => <><FlightsNav /><Outlet /></>;

export const flightRoutes: RouteObject = {
  path: "/flights",
  element: <Shell />,
  children: [
    { index: true, element: page(search, "FlightsHomePage") },
    { path: "search", element: page(search, "FlightResultsPage") },
    { path: "status", element: page(tracking, "FlightStatusPage") },
    { path: "live", element: page(tracking, "LiveTrackerPage") },
    { path: "live/:id", element: page(tracking, "LiveFlightPage") },
    { path: "airports", element: page(info, "AirportsPage") },
    { path: "airports/:code", element: page(info, "AirportPage") },
    { path: "international", element: page(info, "InternationalTravelPage") },
  ],
};
/** Placed behind the sign-in check. */
export const flightAccountRoutes: RouteObject = {
  path: "/flights",
  element: <Shell />,
  children: [
    { path: "book/:offerId", element: <NeedsLatest>{page(booking, "FlightBookPage")}</NeedsLatest> },
    { path: "pay/:id", element: page(booking, "FlightPayPage") },
    { path: "booking/:id", element: page(booking, "FlightBookingPage") },
  ],
};
