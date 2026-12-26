# Deployment

Target: **https://suryatravels.web.app** · Firebase project **`surya-4f39a`** · Hosting target `suryatravels`.

The project is shared with other apps. Deploy **only** the Surya Travels resources: the named Firestore database
`suryatravels`, the functions codebase `surya-travels` and the hosting target `suryatravels`. Never run a bare
`firebase deploy`.

## One-time prerequisites (project owner)

1. **Blaze plan** on `surya-4f39a` (required for Cloud Functions, Secret Manager and the named database).
2. **Firestore database**: Surya uses the project's `(default)` database (no Blaze plan needed for it). Deploying
   `firestore.rules` **replaces** that database's rules: confirm no other app in the project relies on them first.
3. **Authentication** → Sign-in method: enable *Email/Password* and *Google*. Settings → Authorized domains: confirm
   `suryatravels.web.app` (and any custom domain).
4. **Admin bootstrap email**: create `functions/.env.surya-4f39a` (git-ignored) with
   `BOOTSTRAP_ADMIN_EMAILS=<owner email>`.
5. **Payments (optional, test mode)**: see README → Payment setup. Without Razorpay keys the site uses the labelled
   test payment (`PAYMENT_MODE=demo`).
6. **App Check (optional)**: create a reCAPTCHA Enterprise key, register the web app in App Check, set
   `VITE_APPCHECK_SITE_KEY` in `.env.production`, then set `ENFORCE_APP_CHECK=true` after monitoring metrics.
7. **First day of service**: set `SERVICE_START_DATE=YYYY-MM-DD` in `functions/.env` if it should not be the day after
   the timetable is loaded.

## Flights

The flight pages work without any key and say what is not connected yet.

**Surya Airlines' own flights** need no airline account:

1. In Render → Environment, set `FLIGHT_DATA_KEY` (made as shown below). Without it flights cannot be booked.
2. In Admin → Aviation → Surya Airlines → Timetable, add each flight and press "Open for booking".
3. In Admin → Aviation → Settings, open sales.
4. On the day, save each step under "Departures of a day". For a live position, open the departure on a device on board
   that has an internet connection and press "Send this device's position".

**Flights of other airlines**, and live data for them:

1. Open the accounts in `FLIGHT_ACCOUNTS_TO_OPEN.md`.
2. In Render → Environment, set the flight variables listed in `functions/.env.example`. Make `FLIGHT_DATA_KEY` with
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` and keep a safe copy.
3. In Duffel, add a webhook to `https://surya-travels.onrender.com/webhooks/duffel` for order events, and put its
   secret in `DUFFEL_WEBHOOK_SECRET`.
4. With the test token, check search as a member of staff in Admin → Aviation. Customers do not see test results.
5. Change to the live token, enter exchange rates in Admin → Aviation → Settings, make one real booking, then open sales.

`firebase.json` holds the security policy for the map servers, so publish the website together with the server.

## Push alerts

- **Website:** works with the Firebase web app settings already in use. To use your own Web Push key, create it in Firebase console → Project settings → Cloud Messaging and set `VITE_FIREBASE_VAPID_KEY` before building.
- **Server:** needs the Firebase service account it already uses, with Cloud Messaging allowed.
- **Android:** in Firebase console, add an Android app with the package name from `capacitor.config.ts`, download `google-services.json` into `android/app/`, then run `npm run android:build`. Without that file the app builds and works, but has no alerts.

## Release checklist

```bash
npm ci && npm --prefix functions ci
npm run lint && npm run typecheck && npm test && npm run test:functions
npm run emulators   # separate terminal
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npm --prefix functions run test:integration
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx vitest run --config tests/rules/vitest.config.mts
npm run build
npm run test:update                              # real browser: installed version stays until "Install update"
```

Every website release needs a higher `version` in `package.json` and notes in `release.json`: see [UPDATES.md](UPDATES.md).

## Deploy (in this order)

```bash
firebase deploy --only firestore --project surya-4f39a                       # rules + indexes ((default) DB)
firebase deploy --only functions:surya-travels --project surya-4f39a         # backend
firebase deploy --only hosting:suryatravels --project surya-4f39a            # web app
```

## After the first deploy

1. Register with the bootstrap email, verify it, sign in and open `/admin/access` → **Claim Super Admin**.
2. Admin → Settings → **Load Surya timetable** (inserts trains, buses, routes, FAQs and coupons; never overwrites).
3. Review Admin → Content (contact details, policies) and Settings (fees, GST, cancellation slabs).
4. Verify: home page, a train and a bus search on/after the start date, a test-payment booking, ticket PDF,
   cancellation, live status, and admin access denied for a normal customer.

## Rollback

- Hosting: publish the older code under a higher version. *Rollback* in the Firebase console only helps new visitors;
  people who installed the bad version keep it (see [UPDATES.md](UPDATES.md)).
- Functions: redeploy the previous commit with `--only functions:surya-travels`.
- Rules: redeploy the previous `firestore.rules`.

## CI/CD

`.github/workflows/ci.yml` runs lint, typecheck, unit tests and the build on every push and pull request. The deploy
job runs only on `main`, only after the checks pass, and only when the repository variable `ENABLE_DEPLOY=true` is set (do this after the first manual deploy is verified).
Preferred: **Workload Identity Federation** (`GCP_WORKLOAD_IDENTITY_PROVIDER`, `GCP_SERVICE_ACCOUNT` secrets);
never commit service-account JSON.
