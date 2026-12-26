import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { existsSync } from "node:fs";
import { readRelease, releasePlugin } from "./scripts/release-plugin.mjs";
import { fileURLToPath, URL } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  // Android alerts need the Firebase file of the Android app; without it the app must not ask for a push token.
  define: { __APP_VERSION__: JSON.stringify(readRelease(root).version), __ANDROID_PUSH__: JSON.stringify(existsSync(fileURLToPath(new URL("./android/app/google-services.json", import.meta.url)))) },
  plugins: [react(), tailwindcss(), releasePlugin(root)],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "@shared": fileURLToPath(new URL("./functions/src/shared", import.meta.url)),
    },
    dedupe: ["zod"],
  },
  build: {
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes("node_modules/firebase") || id.includes("node_modules/@firebase")) return "firebase";
          return undefined;
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/unit/**/*.test.{ts,tsx}"],
    css: false,
  },
} as never);
