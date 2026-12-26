# Surya Travels mobile app (Android, iOS-ready) and installable PWA

The mobile app reuses the website: the same React + Vite build (`dist/`) runs inside a native shell made with
[Capacitor 9](https://capacitorjs.com/). There is no second codebase. The website is also an installable
Progressive Web App (PWA).

| | Website / PWA | Android app | iOS app |
|---|---|---|---|
| Code | `src/` | same `dist/` build | same `dist/` build |
| Origin | `https://suryatravels.web.app` | `https://localhost` | `capacitor://localhost` |
| Backend | Render (`VITE_API_BASE_URL`) | same | same |
| Native project | — | `android/` (committed) | not generated yet (`npx cap add ios`, needs a Mac) |

App id `in.suryatravels.app`, name **Surya Travels**. Configuration: [`capacitor.config.ts`](../capacitor.config.ts).

## 1. Installable website (PWA)

Files:

- `public/manifest.webmanifest`: name, colours, start URL, icons and shortcuts (Search trains, Search buses, PNR status).
- `public/icons/*.png`: 192 and 512 px icons, a maskable 512 px icon and a 180 px Apple touch icon, all made from
  `public/logo/surya-mark.svg` by `npm run icons` (`scripts/generate-app-icons.py`, needs Python with Pillow).
- `public/sw.js`: the service worker, registered by `src/main.tsx` in production builds on the website only.
- `index.html`: `<link rel="manifest">`, the Apple touch icon and the app-capable meta tags.
- `firebase.json`: `/sw.js`, `/version.json`, `/precache.json` and `/manifest.webmanifest` are served `no-cache`. `/version.json` may be read from anywhere, because the Android app asks for it from `https://localhost`.

### Which version the website serves

The customer keeps the version they have until they press **Install update** (see [UPDATES.md](UPDATES.md)).

- A whole version (`index.html`, every file in `/assets`, icons and manifest) is saved in the cache `surya-v-<version>`.
  The cache `surya-installed` holds the name of the installed one. `public/sw.js` only reads that name;
  `src/app/installed.ts` saves versions and changes it.
- With nothing saved (a first visit, a cleared cache, a browser that saves nothing) the website itself is served, which is
  always the latest version.
- Only **same-origin GET** requests are handled. API calls to Render, Firebase, Razorpay, map tiles and every other
  cross-origin request, `/api/*`, `/__/*`, `/version.json` and `/precache.json` are **never cached**.
- `public/sw.js` itself is not part of a version: a changed one reaches everybody at once, so it must keep working with
  every version people may have installed.

Install: open https://suryatravels.web.app in Chrome on Android and choose **Install app** (or the install
prompt). On iPhone, use Safari → Share → **Add to Home Screen**. On desktop Chrome/Edge, use the install icon in
the address bar.

Check after a deploy: DevTools → Application → Manifest should show no errors and the icons; Service workers
should show `sw.js` as activated. Lighthouse's PWA/installability check should pass.

## 2. Native app (Capacitor)

### What is set up

- Packages: `@capacitor/core`, `@capacitor/android`, `@capacitor/ios`, `@capacitor/cli` (dev), plus the plugins
  `app` (Android back button), `status-bar`, `splash-screen`, `filesystem` + `share` (ticket PDFs) and
  `geolocation` (driver GPS page).
- `src/native/platform.ts`: the only place that talks to Capacitor. Every helper falls back to the normal browser
  behaviour on the website, and plugins load lazily so the website bundle does not grow.
  - `isNativeApp()`: true only inside the Android/iOS app.
  - `initNativeShell()` (called from `src/main.tsx`): adds the `native-app` class to `<html>`, sets status-bar
    styling, hides the splash screen and handles the **Android back button** (go back in the app history, exit from
    the first screen).
  - `saveGeneratedFile()`: on the website the PDF downloads as before. In the app the PDF is written to the app
    cache and the **system share sheet** opens (Save to Files/Drive, WhatsApp, a PDF viewer), because WebViews
    ignore blob downloads. Used by `src/utils/ticketPdf.ts`.
  - `watchLocation()`: in the app, the Capacitor Geolocation plugin with the system location-permission prompt; on
    the website, `navigator.geolocation`. Used by `src/pages/driver/DriverTrackingPage.tsx`.
  - `publicUrl()`: share links (bus tracking share, train status share) point at `https://suryatravels.web.app`
    rather than the WebView's `https://localhost`.
- Safe areas: `index.html` already uses `viewport-fit=cover`. The `html.native-app` rules at the end of
  `src/index.css` pad the page by `env(safe-area-inset-*)`, draw a navy strip behind the status bar, offset sticky
  headers and pad full-screen overlays and bottom bars. They do not apply on the website.
- Android: `android/` is a standard Capacitor project. Launcher icons (adaptive, navy background) and splash
  screens are made by `npm run icons`. `AndroidManifest.xml` adds `ACCESS_FINE_LOCATION` /
  `ACCESS_COARSE_LOCATION` (foreground only, no background location) and sets `allowBackup="false"` so sign-in
  tokens are not copied into device backups.

### Backend and Firebase

- **API base URL:** the app uses `.env.production`, so it calls `https://surya-travels.onrender.com`. Nothing
  else to set. To point a build at another backend, change `VITE_API_BASE_URL` and run `npm run cap:sync`.
- **CORS:** `functions/src/server.ts` always allows `https://localhost`, `capacitor://localhost` and
  `http://localhost` along with the website, whatever `CORS_ORIGINS` says on Render. The same list is passed to the
  Socket.IO server (live tracking). **The Render service must be redeployed with this change** before the app can
  call the API (Render deploys on a push to `main` if auto-deploy is on).
- **Sign-in:** email + password, password reset and email verification work in the app. `src/firebase/config.ts`
  uses `initializeAuth` with IndexedDB persistence inside the app (the default resolver cannot run in a WebView).
  **Google sign-in is hidden in the app**: Google blocks its sign-in popup inside embedded WebViews, so the login
  and register pages show a note instead. A user who signed up with Google can use "Forgot password" once to set a
  password for the same email. To add native Google sign-in later, use `@capacitor-firebase/authentication`
  (needs the Android SHA-1/SHA-256 fingerprints added to the Firebase Android app and a `google-services.json`).
- **Authorised domains:** email/password sign-in does not need them. Firebase already lists `localhost` by default;
  if it was removed, add it back under Firebase console → Authentication → Settings → Authorised domains.
- **Payments:** the clearly labelled test gateway runs entirely inside the app. Razorpay Checkout
  (`checkout.razorpay.com`) also loads inside the WebView once live keys exist; test UPI-app hand-off on a real
  device before launch, because UPI intent links leave the WebView.

### Build commands

| Command | What it does |
|---|---|
| `npm run cap:sync` | `npm run build`, then copies `dist/` and plugin code into the native projects |
| `npm run android:open` | Opens `android/` in Android Studio |
| `npm run android:run` | Sync, then install and launch on a connected device/emulator (`cap run android`) |
| `npm run android:build` | Sync, then `gradlew assembleDebug` → `android/app/build/outputs/apk/debug/app-debug.apk` |
| `npm run android:build -- release` | Sync, then a signed APK for GitHub Releases → `android/app/build/outputs/apk/release/surya-travels-<version>.apk` |
| `npm run android:build -- bundle` | Sync, then a signed bundle for Google Play → `android/app/build/outputs/bundle/release/app-release.aab` |
| `npm run icons` | Regenerates PWA icons, Android launcher icons and splash screens from the logo |
| `npm run ios:open` | Opens the iOS project in Xcode (after `npx cap add ios` on a Mac) |

Run `npm run cap:sync` after **every** web change you want in the app: the app ships a copy of `dist/`, it does not
load the live website.

### Android prerequisites (Windows)

1. **JDK 21, required.** The Capacitor 9 plugins compile with a Java 21 toolchain; with only JDK 17 the build
   stops with *"Cannot find a Java installation … matching {languageVersion=21}"*. Install Temurin 21
   (https://adoptium.net) or use Android Studio's bundled JBR, and set `JAVA_HOME` to it.
2. **Android SDK** with *Android SDK Platform 37* (the project's `compileSdkVersion`, see
   `android/variables.gradle`), *Build-Tools* and *Platform-Tools*. Install them from Android Studio → SDK Manager.
   The SDK on this machine is at `%LOCALAPPDATA%\Android\Sdk`.
3. Either set `ANDROID_HOME` to the SDK folder, or create `android/local.properties` (git-ignored) containing
   `sdk.dir=C\:\\Users\\<you>\\AppData\\Local\\Android\\Sdk`.
4. The first Gradle run downloads Gradle itself (version in `android/gradle/wrapper/gradle-wrapper.properties`)
   and the Android libraries, so it needs internet access. Missing SDK platforms are installed automatically
   (Platform 37 was installed this way on the development machine). If the wrapper download times out
   (`Downloading … gradle-9.8.2-all.zip failed: timeout`), run it again, or raise `networkTimeout` in
   `gradle-wrapper.properties`.

Then:

```powershell
npm run android:build
```

Install the debug APK on a phone with USB debugging on (`adb install -r android/app/build/outputs/apk/debug/app-debug.apk`),
or use `npm run android:run`.

### Signing key

Android installs an update only if it is signed with **the same key** as the installed app and has a higher `versionCode`.
Make the key once and use it for every release.

1. Make it, outside the project. The command asks for a password; choose a long one.

   ```powershell
   New-Item -ItemType Directory -Force "$HOME\surya-key"; & "$env:JAVA_HOME\bin\keytool.exe" -genkeypair -keystore "$HOME\surya-key\surya-release.jks" -alias surya -keyalg RSA -keysize 4096 -validity 10000
   ```

2. Tell Gradle where it is, in `C:\Users\<you>\.gradle\gradle.properties` (make the file if it is missing). Use `/` in the path.

   ```properties
   SURYA_KEYSTORE=C:/Users/<you>/surya-key/surya-release.jks
   SURYA_KEYSTORE_PASSWORD=<the password>
   ```

   Environment variables with the same names work too. `SURYA_KEY_ALIAS` (default `surya`) and `SURYA_KEY_PASSWORD`
   (default: the same password) are only needed if yours differ.
3. **Keep a copy** of the `.jks` file and its password in two safe places, such as a password manager and a USB drive.
   If the key is lost, nobody can update: everyone has to uninstall the app and install a new one. If somebody else gets it,
   they can make updates that look like yours.
4. Never put the key or its password in the project. `.gitignore` refuses `*.jks`, `*.keystore` and `*.p12`.

Without the key, `npm run android:build -- release` stops with "No signing key". Debug builds need none, but are signed
with a different key: whoever has a debug build must **uninstall it once** before installing the first signed APK.

`versionName` and `versionCode` come from `version` in `package.json` (1.2.3 becomes 10203), so there is nothing to change in Gradle.
How to publish an APK: [UPDATES.md](UPDATES.md#android-app).

For Google Play use `npm run android:build -- bundle` and upload the `.aab`. Play requires a privacy policy URL
(`https://suryatravels.web.app/policies/privacy`) and a Data safety form (location is used by the driver page only while it
is open; payments go through Razorpay). An app from Play must be updated by Play, so turn off the in-app download first.

### iOS (needs a Mac with Xcode)

```bash
npm run build && npx cap add ios && npx cap sync ios && npx cap open ios
```

Then in Xcode: set the Team and bundle id `in.suryatravels.app`, and add to `ios/App/App/Info.plist`:

- `NSLocationWhenInUseUsageDescription`: "Surya Travels uses your location to share the bus position with passengers while you drive."
- `NSPhotoLibraryAddUsageDescription` (only if you add "save to Photos"): not needed for PDF sharing.

`capacitor://localhost` is already allowed by the backend CORS. Run `npm run icons` and use Xcode's asset catalog
for the iOS app icon (1024 px from `public/icons/icon-512.png` upscaled or re-exported from the SVG).

## 3. Known limits

- The app bundles a copy of the website. A website release reaches app users only when an APK is published too.
- The driver GPS page sends positions only while the app is in the foreground; Android/iOS pause it when the screen
  locks. True background tracking would need a foreground-service plugin such as
  `@capacitor-community/background-geolocation` and the background-location permission review on Play.
