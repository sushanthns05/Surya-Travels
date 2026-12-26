# Releases and "Update available"

Customers keep the version they have until they choose a new one. The website offers **Install update**, the Android app
**Download update**.

## Publish a website release

1. Raise `version` in `package.json` (and run `npm install --package-lock-only`). Use `1.2.3`, at most two digits after each dot.
2. In `release.json`, write what is new in `notes`, in English, Hindi and Kannada. One to three short lines.
3. `npm run build`, then all checks, then `npm run test:update` (a real browser: A stays, install, B loads).
4. Push to `main` first (the server), then publish the website:
   `npx firebase deploy --only hosting:suryatravels --project surya-4f39a`.

Every deploy first runs `scripts/check-release.mjs`. It refuses:

- changed files under a version that is already on the website (nobody would be offered them),
- a lower version than the one on the website,
- a release that forgets the last required version,
- an APK that is not on GitHub Releases.

## `release.json`

| Field | Meaning |
|---|---|
| `required` | `true` only for critical fixes: new bookings stop until the customer updates. |
| `lastRequired` | After a required release, the next one goes back to `"required": false` and names it here, such as `"1.2.0"`. Whoever skipped it still has to update. |
| `apk` | The newest APK on GitHub Releases, or `null`. Android users are offered this version, not the website's. |
| `notes` | What is new, per language. |

The build turns it into `version.json` (public) and `precache.json` (every file with its size and SHA-256).

## Android app

One-time: make the [signing key](MOBILE_APP.md#signing-key).

1. Publish the website release above first, with `apk` still on the old version.
2. `npm run android:build -- release`. It prints the exact `gh release create` command.
3. Run that command. The file must be called `surya-travels-<version>.apk` under the tag `v<version>`.
4. Try the APK on a phone.
5. Set `"apk": "<version>"` in `release.json`. This does not change the website's files, so the version stays the same.
   Build and publish the website again. The app now offers the download.

Android asks each customer once to allow installs from their browser.

**Google's developer verification.** Google is starting to block new installs, on certified phones, of apps whose developer has not
registered with it, also outside Google Play. It began in four countries in 2026 and continues worldwide from 2027; no date for
India was found on 26 December 2026. Register the developer and the package `in.suryatravels.app` with the signing key
before then: https://support.google.com/android-developer-console/answer/16561738

## What the customer sees

- The check runs on launch, on coming back to the app, when the internet returns and every 30 minutes.
- The website downloads the new version in the background (with data saver on, only when asked), checks every file and
  then offers **Install update**. A failed download keeps the old version and can be tried again; it goes on where it stopped.
- **Later** hides the banner for 24 hours. "App version" in the menus and the footer always works.
- The banner stays away from checkout, payment, seat selection, flight booking and crew GPS, and appears afterwards.
- A required update stops the start of a new booking only. A booking already on the screen can be finished, and payment for an
  existing booking is never stopped.
- Installing reloads only the tab where it was pressed. Other tabs go on with the old version, whose files are kept until the next install.

## What is not held back

- Server changes, fares, timetables, announcements and texts saved in Admin show at once.
- `public/sw.js` reaches everybody at once.
- The release that brought this feature (1.1.0) installed itself, because the version before it always did.
- If the browser's storage is cleared, or a first visit ends before everything is saved, the next visit gets the latest version.
- Rolling back in the Firebase console does not take a version away from people who installed it. Publish the older code
  under a higher number instead.

## Changing the server without breaking older versions

The server changes for everybody at once, while customers may be several versions behind.
`functions/src/__tests__/olderApps.test.ts` sends it the requests of 1.1.0. These changes break older versions:

- removing or renaming an operation, or a field in an answer, or changing its type or unit,
- making a new field compulsory, or an existing rule stricter,
- new compulsory steps at checkout,
- a new price part that is not in the total the older version shows (Premium Tatkal and flights refuse a higher total),
- new values where older versions expect a fixed list, such as a booking status, quota or class,
- changes to the live-tracking messages, the CORS list, or the sign-in.

Do it in steps instead: add the new field as optional, publish, make that release required, and only later drop the old way.

**Already broken:** Android apps built before photo ID became compulsory (22 December 2026) cannot book, because they do not
send one. They also have no update check, so those customers must install the new APK by hand. Turning off "photo ID
required" in Admin → Settings lets them book again meanwhile.
