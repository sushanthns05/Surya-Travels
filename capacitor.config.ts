import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Surya Travels native app (Android first, iOS-ready). The app ships the same Vite build as the website (`dist/`)
 * and talks to the Render backend set in .env.production (VITE_API_BASE_URL). See docs/MOBILE_APP.md.
 *
 * WebView origins: Android https://localhost, iOS capacitor://localhost — both must be allowed by the backend CORS.
 */
const config: CapacitorConfig = {
  appId: "in.suryatravels.app",
  appName: "Surya Travels",
  webDir: "dist",
  android: {
    // Release builds must never load mixed (http) content.
    allowMixedContent: false,
  },
  ios: {
    contentInset: "never",
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 800,
      backgroundColor: "#142B4A",
      showSpinner: false,
    },
    SystemBars: {
      insetsHandling: "native",
      initialViewportFitValueHint: "cover",
    },
  },
};

export default config;
