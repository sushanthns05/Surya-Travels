import { lazy, Suspense, type ReactNode } from "react";
import { createBrowserRouter, Navigate } from "react-router";
import { Layout } from "./Layout";
import { RouteErrorPage } from "./RouteErrorPage";
import { RequireAdmin, RequireAuth } from "@/routes/guards";
import { Spinner } from "@/components/common/ui";
import { HomePage } from "@/pages/home/HomePage";
import { TrainSearchPage } from "@/pages/trains/TrainSearchPage";
import { TrainDetailsPage } from "@/pages/trains/TrainDetailsPage";
import { BusStatusLookupPage, TrainRunningPage, TrainStatusLookupPage } from "@/pages/trains/TrainStatusPages";
import { VacantBerthsPage } from "@/pages/trains/VacantBerthsPage";
import { BusSearchPage } from "@/pages/buses/BusSearchPage";
import { BusSeatsPage } from "@/pages/buses/BusSeatsPage";
import { CheckoutPage } from "@/pages/checkout/CheckoutPage";
import { PaymentPage } from "@/pages/checkout/PaymentPage";
import { ConfirmationPage } from "@/pages/checkout/ConfirmationPage";
import { AccountPage } from "@/pages/account/AccountPage";
import { ForgotPasswordPage, LoginPage, RegisterPage } from "@/pages/auth/AuthPages";
import { HelpPage, ModeLandingPage, NotFoundPage, PnrStatusPage, PolicyPage } from "@/pages/info/InfoPages";
import { TrackingHubPage } from "@/pages/tracking/TrackingHubPage";
import { TrainTrackingDetailPage, TrainTrackingSearchPage } from "@/pages/tracking/TrainTrackingPages";
import { BusTrackingDetailPage, BusTrackingSearchPage } from "@/pages/tracking/BusTrackingPages";
import { flightAccountRoutes, flightRoutes } from "@/pages/flights/routes";
import { DriverTrackingPage } from "@/pages/driver/DriverTrackingPage";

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
      { path: "/trains/:trainId", element: <TrainDetailsPage /> },
      { path: "/trains/:trainId/running", element: <TrainRunningPage mode="train" key="train" /> },
      { path: "/train-status", element: <TrainStatusLookupPage /> },
      { path: "/vacant-berths", element: <VacantBerthsPage /> },
      { path: "/bus-status", element: <BusStatusLookupPage /> },
      { path: "/buses/:busId/running", element: <TrainRunningPage mode="bus" key="bus" /> },
      { path: "/tracking", element: <TrackingHubPage /> },
      { path: "/tracking/trains", element: <TrainTrackingSearchPage /> },
      { path: "/tracking/trains/:trainNumber", element: <TrainTrackingDetailPage /> },
      { path: "/tracking/trains/:trainNumber/:journeyDate", element: <TrainTrackingDetailPage /> },
      { path: "/tracking/buses", element: <BusTrackingSearchPage /> },
      { path: "/tracking/buses/:busId", element: <BusTrackingDetailPage /> },
      { path: "/tracking/buses/:busId/:tripId", element: <BusTrackingDetailPage /> },
      { path: "/track/share/:shareToken", element: <BusTrackingDetailPage shareMode /> },
      { path: "/buses", element: <ModeLandingPage mode="bus" /> },
      { path: "/buses/search", element: <BusSearchPage /> },
      { path: "/buses/:busId/seats", element: <BusSeatsPage /> },
      flightRoutes,
      { path: "/pnr-status", element: <PnrStatusPage /> },
      { path: "/help", element: <HelpPage /> },
      { path: "/about", element: lazyEl(<AboutPage />) },
      { path: "/policies/:policy", element: <PolicyPage /> },
      { path: "/login", element: <LoginPage /> },
      { path: "/register", element: <RegisterPage /> },
      { path: "/forgot-password", element: <ForgotPasswordPage /> },
      {
        element: <RequireAuth />,
        children: [
          { path: "/checkout/:bookingType", element: <CheckoutPage /> },
          { path: "/payment/:bookingId", element: <PaymentPage /> },
          { path: "/booking/confirmation/:bookingId", element: <ConfirmationPage /> },
          flightAccountRoutes,
          { path: "/account", element: <AccountPage /> },
          { path: "/account/:tab", element: <AccountPage /> },
          { path: "/driver/tracking", element: <DriverTrackingPage /> },
          { path: "/admin/access", element: lazyEl(<AdminAccessPage />) },
        ],
      },
      { path: "/my-bookings", element: <Navigate to="/account/bookings" replace /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
  {
    path: "/admin",
    element: <RequireAdmin />,
    errorElement: <RouteErrorPage />,
    children: [{ path: "*", element: lazyEl(<AdminApp />) }, { index: true, element: lazyEl(<AdminApp />) }],
  },
]);
