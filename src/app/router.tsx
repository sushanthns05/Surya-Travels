import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { createBrowserRouter, Navigate } from "react-router";
import { Layout } from "./Layout";
import { RouteErrorPage } from "./RouteErrorPage";
import { RequireAdmin, RequireAuth } from "@/routes/guards";
import { Spinner } from "@/components/common/ui";
import { NeedsLatest, UpdateBanner } from "@/components/update/UpdateNotice";
import { HomePage } from "@/pages/home/HomePage";
import { TrainSearchPage } from "@/pages/trains/TrainSearchPage";
import { BusSearchPage } from "@/pages/buses/BusSearchPage";
import { CheckoutPage } from "@/pages/checkout/CheckoutPage";
import { PaymentPage } from "@/pages/checkout/PaymentPage";
import { HelpPage, ModeLandingPage, NotFoundPage, PnrStatusPage, PolicyPage } from "@/pages/info/InfoPages";
import { flightAccountRoutes, flightRoutes } from "@/pages/flights/routes";

/** A page downloaded only when somebody opens it, so the first visit stays quick. */
const named = <K extends string, M extends Record<K, ComponentType<any>>>(load: () => Promise<M>, name: K) => lazy<M[K]>(() => load().then((m) => ({ default: m[name] })));
const runStatus = () => import("@/pages/trains/TrainStatusPages");
const auth = () => import("@/pages/auth/AuthPages");
const trainTracking = () => import("@/pages/tracking/TrainTrackingPages");
const busTracking = () => import("@/pages/tracking/BusTrackingPages");
const TrainDetailsPage = named(() => import("@/pages/trains/TrainDetailsPage"), "TrainDetailsPage");
const TrainRunningPage = named(runStatus, "TrainRunningPage");
const TrainStatusLookupPage = named(runStatus, "TrainStatusLookupPage");
const BusStatusLookupPage = named(runStatus, "BusStatusLookupPage");
const VacantBerthsPage = named(() => import("@/pages/trains/VacantBerthsPage"), "VacantBerthsPage");
const BusSeatsPage = named(() => import("@/pages/buses/BusSeatsPage"), "BusSeatsPage");
const ConfirmationPage = named(() => import("@/pages/checkout/ConfirmationPage"), "ConfirmationPage");
const AccountPage = named(() => import("@/pages/account/AccountPage"), "AccountPage");
const LoginPage = named(auth, "LoginPage");
const RegisterPage = named(auth, "RegisterPage");
const ForgotPasswordPage = named(auth, "ForgotPasswordPage");
const TrackingHubPage = named(() => import("@/pages/tracking/TrackingHubPage"), "TrackingHubPage");
const TrainTrackingSearchPage = named(trainTracking, "TrainTrackingSearchPage");
const TrainTrackingDetailPage = named(trainTracking, "TrainTrackingDetailPage");
const BusTrackingSearchPage = named(busTracking, "BusTrackingSearchPage");
const BusTrackingDetailPage = named(busTracking, "BusTrackingDetailPage");
const DriverTrackingPage = named(() => import("@/pages/driver/DriverTrackingPage"), "DriverTrackingPage");
// The admin console is code-split so customers never download it.
const AdminApp = lazy(() => import("@/pages/admin/AdminApp"));
const AdminAccessPage = lazy(() => import("@/pages/admin/AdminAccessPage"));
const AboutPage = lazy(() => import("@/pages/info/AboutPage"));
const lazyEl = (node: ReactNode) => <Suspense fallback={<Spinner className="py-24" />}>{node}</Suspense>;

export const router = createBrowserRouter([
  {
    element: <Layout />,
    errorElement: <RouteErrorPage />,
    children: [
      { path: "/", element: <HomePage /> },
      { path: "/trains", element: <ModeLandingPage mode="train" /> },
      { path: "/trains/search", element: <TrainSearchPage /> },
      { path: "/trains/:trainId", element: lazyEl(<TrainDetailsPage />) },
      { path: "/trains/:trainId/running", element: lazyEl(<TrainRunningPage mode="train" key="train" />) },
      { path: "/train-status", element: lazyEl(<TrainStatusLookupPage />) },
      { path: "/vacant-berths", element: lazyEl(<VacantBerthsPage />) },
      { path: "/bus-status", element: lazyEl(<BusStatusLookupPage />) },
      { path: "/buses/:busId/running", element: lazyEl(<TrainRunningPage mode="bus" key="bus" />) },
      { path: "/tracking", element: lazyEl(<TrackingHubPage />) },
      { path: "/tracking/trains", element: lazyEl(<TrainTrackingSearchPage />) },
      { path: "/tracking/trains/:trainNumber", element: lazyEl(<TrainTrackingDetailPage />) },
      { path: "/tracking/trains/:trainNumber/:journeyDate", element: lazyEl(<TrainTrackingDetailPage />) },
      { path: "/tracking/buses", element: lazyEl(<BusTrackingSearchPage />) },
      { path: "/tracking/buses/:busId", element: lazyEl(<BusTrackingDetailPage />) },
      { path: "/tracking/buses/:busId/:tripId", element: lazyEl(<BusTrackingDetailPage />) },
      { path: "/track/share/:shareToken", element: lazyEl(<BusTrackingDetailPage shareMode />) },
      { path: "/buses", element: <ModeLandingPage mode="bus" /> },
      { path: "/buses/search", element: <BusSearchPage /> },
      { path: "/buses/:busId/seats", element: <NeedsLatest>{lazyEl(<BusSeatsPage />)}</NeedsLatest> },
      flightRoutes,
      { path: "/pnr-status", element: <PnrStatusPage /> },
      { path: "/help", element: <HelpPage /> },
      { path: "/about", element: lazyEl(<AboutPage />) },
      { path: "/policies/:policy", element: <PolicyPage /> },
      { path: "/login", element: lazyEl(<LoginPage />) },
      { path: "/register", element: lazyEl(<RegisterPage />) },
      { path: "/forgot-password", element: lazyEl(<ForgotPasswordPage />) },
      {
        element: <RequireAuth />,
        children: [
          { path: "/checkout/:bookingType", element: <NeedsLatest><CheckoutPage /></NeedsLatest> },
          { path: "/payment/:bookingId", element: <PaymentPage /> },
          { path: "/booking/confirmation/:bookingId", element: lazyEl(<ConfirmationPage />) },
          flightAccountRoutes,
          { path: "/account", element: lazyEl(<AccountPage />) },
          { path: "/account/:tab", element: lazyEl(<AccountPage />) },
          { path: "/driver/tracking", element: lazyEl(<DriverTrackingPage />) },
          { path: "/admin/access", element: lazyEl(<AdminAccessPage />) },
        ],
      },
      { path: "/my-bookings", element: <Navigate to="/account/bookings" replace /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
  {
    path: "/admin",
    element: <><UpdateBanner /><RequireAdmin /></>,
    errorElement: <RouteErrorPage />,
    children: [{ path: "*", element: lazyEl(<AdminApp />) }, { index: true, element: lazyEl(<AdminApp />) }],
  },
]);
