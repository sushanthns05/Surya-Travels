import { Outlet, ScrollRestoration } from "react-router";
import { Header } from "@/components/navigation/Header";
import { Footer } from "@/components/navigation/Footer";
import { UpdateBanner } from "@/components/update/UpdateNotice";
import { AnnouncementBar } from "@/components/navigation/AnnouncementBar";
import { VerifyEmailBanner } from "@/pages/auth/VerifyEmailBanner";

export function Layout() {
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">Skip to content</a>
      <UpdateBanner />
      <AnnouncementBar />
      <Header />
      <VerifyEmailBanner />
      <main id="main" className="flex-1">
        <Outlet />
      </main>
      <Footer />
      <ScrollRestoration />
    </div>
  );
}
