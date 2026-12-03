# Google Play data safety: Conjure (Android)

This describes what the code in this repository collects, shares and deletes, so the Play Console Data safety form can be answered from it. It is checked by `test/play-data-safety.test.js` against the shipped sources. If the code changes, update this file in the same commit. Facts below are as of round 35 (2026-12-03).

## What the Android app is

- `android/src/com/conjure/app/MainActivity.java` is a full-screen WebView around the Conjure web app. The app itself has no native sign-in, no native forms and no local database.
- The web app (sign-in, prompts, deliverables) runs on the Conjure server. Everything in the "Account and server data" section is held by that server, not on the phone.
- Release builds point the WebView at the server in `android/res/values/config.xml` (`server_url`). The committed value is the local development address (`http://localhost:4317/`). **Before submission, set the release server to an `https://` host and state that host in the Console.** `android/build.sh` refuses a plain `http://` `CONJURE_URL` unless it is localhost or a private LAN address, or `CONJURE_ALLOW_CLEARTEXT=1` is set (`test/android-build-guard.test.js`). `AndroidManifest.xml` sets `usesCleartextTraffic="true"` for development; it should be removed or limited to debug builds before release, so that data is encrypted in transit.

## Permissions

The manifest declares only:

- `android.permission.INTERNET`: loading the web app and calling the server.
- `android.permission.ACCESS_NETWORK_STATE`: declared, but no app code reads network state. The offline page is shown from the WebView's own load error (`MainActivity.java`, `onReceivedError`). Removing it is an open item: the Amplitude Android SDK may check connectivity, and that cannot be verified offline (the SDK is fetched at build time). Remove it only after confirming the SDK does not need it, and update this line and the manifest together.

No location, contacts, camera, microphone, storage, phone, advertising ID or account permission is declared.

The app targets `targetSdk 35` (`android/AndroidManifest.xml`), which meets the Play requirement for new apps and updates.

## Data collected by the Android app (Amplitude analytics)

`android/src/com/conjure/app/ConjureApp.java` starts the Amplitude Android SDK with a public API key. It is configured to track:

- Sessions.
- Screen views (the Android counterpart of web page views).

App lifecycle events (app open, foreground and background) are not tracked.

Turned off in the same file: element and frustration interactions, deep links, remote config, diagnostics, IP address, city, DMA, latitude and longitude, advertising ID, app-set ID, and location listening. Amplitude does not receive a user ID from the app; events carry the SDK's own device and session identifiers.

Data safety answer to give for this: **App activity (app interactions: sessions, screen views) and Device or other IDs (Amplitude device and session identifiers)**, collected for **analytics**, **not** linked to the person's identity by the app, **not** sold, **shared** with Amplitude (the analytics processor). Data is in transit over HTTPS to Amplitude's US zone.

The web app uses the same analytics set (page views and sessions only; see `public/amplitude-boot.js`), so the web answers are the same.

## Account and server data (Cumulus ID sign-in)

Sign-in is through Cumulus ID only (`src/cid.js`, issuer `id.cumuluscloud.app`). The app has no password or PIN.

Stored on the Conjure server for each signed-in account (`src/access.js`):

- **Name**: the Cumulus ID username, or handle, or email address if no username is set. Note that the email address can be stored as the display name when no username exists, so the Console should declare **Email address** as well as **Name** if that case applies.
- **Cumulus ID reference**: the Cumulus ID subject, kept so the same person returns to the same account. It is not shown to other users, and account ids are a keyed hash of it.
- **Monthly build count** and the **plan** information used to limit builds.
- **Sign-in session** cookies (signed, expiring) and the sealed Cumulus ID token cookie. These are set by the server and held by the WebView cookie store. They are needed for sign-in and are not used for advertising. The Android app sets `android:allowBackup="false"`, so these cookies and the WebView's other local data are not copied into Android backups or device-to-device transfers.

Data safety answer to give for this: **Personal info (name, email address if used as the name), User IDs (Cumulus ID reference, account id)**, collected for **account management** and **app functionality**, **not** shared for advertising, **encrypted in transit** (once the release server is https), and **deletable** (see below).

## User content (prompts, briefs and generated files)

- Prompts, uploaded or typed briefs, and the generated deliverable files are stored in the account's folder on the server (`src/workspace.js`, per-account folders from `src/access.js`).
- They are sent to the AI model provider that serves the build: the Anthropic API when that key is configured, or the open-weights model server when configured (`src/config.js`, `src/providers.js`). Those providers receive the prompt text.
- When Conjure Search is on and a search engine is configured (`CONJURE_SEARCH` not `off`, plus a Yandex key or VEIL URL), search queries are sent to that engine; VEIL is the fallback when Yandex fails (`src/search/index.js`). With neither configured, no search query leaves the server.

Data safety answer to give for this: **Other (user-generated prompts and files)**, collected for **app functionality**, **shared** with the AI model provider and the search provider, which process it to run the build. Say that prompts and files are not used for advertising.

## Ads

`android/src/com/conjure/app/AdsConfig.java` sets `ADS_ENABLED = false`. No Google Mobile Ads or UMP SDK is in the build, and no ad is shown. So no advertising ID is collected and no ad data is declared.

One thing is declared that the code does not use: `android/AndroidManifest.xml` carries a `com.google.android.gms.ads.APPLICATION_ID` meta-data entry (an AdMob app ID) with no Ads SDK in the build. Play Console can detect an AdMob app ID in the uploaded APK, so the Console answer must account for it until William decides the AdMob IDs (open item 3 in the round 89 list). It is not removed here, because that changes the manifest while the decision is open.

Ads: off. When ads are switched on, this file must be updated first: declare advertising data, use the UMP consent form in the EEA and UK, and request the advertising ID only with consent.

## Deletion

- **Web deletion page**: `GET /account/delete` (`public/account-delete.html`) explains what is deleted. Users can use it from a browser. Google Play needs this public URL in the Console; set it to `https://<product host>/account/delete` once the release host is known.
- **Endpoint**: `POST /api/account/delete` (`src/server.js`) requires `{"confirm":"DELETE"}`. It refuses while a build is running (409). On success it removes the account's build folder, its record, its monthly count and its plan cache entry, and clears the session cookies (`AccessStore.deleteUser`, `src/access.js`).
- **Not deleted by that endpoint**: the Cumulus ID itself (it is held by Cumulus, outside this app) and the Amplitude analytics events already sent (held by Amplitude under its retention settings). The deletion page names the Cumulus ID exception and the Amplitude exception.
- **In-app control**: the Android app has no native **Delete account** button. It is a WebView around the web app, so the signed-in **Delete account** link (`public/index.html`, shown once the page knows a signed-in user) is reachable inside the app. The WebView keeps `/account/delete` in the app (`MainActivity.java` intercepts only `conjure://server`), and the deletion page has its own confirm step. A native Settings or Account control is still an open item (see below).

Data safety answer to give for deletion: **Yes, users can request deletion** of their account data, with the web URL above. Data is retained in the case of Amplitude analytics as stated above.

## Data not collected

No location, contacts, photos, microphone, camera, health, financial data, or advertising ID. No data is sold.

## Open items before submission

1. **Release server host**: set an `https://` host in `config.xml`, remove or limit `usesCleartextTraffic`, and state it in the Console.
2. **Native in-app Delete account** under Settings or Account in the Android app (store rules section 2). Until it exists, the signed-in Delete account link inside the WebView and the web deletion URL are the declared routes.
3. **HRVST consent (decision pending from William)**: this repository has no HRVST collection code, so nothing here needs an HRVST consent gate. Store rules section 5 still applies to any build that ships HRVST.
4. **Amplitude SDK identifiers**: confirm in the Amplitude SDK version actually vendored which device and session identifiers it stores, and match the Console answer to that.
5. ~~**Deletion page wording**~~: done in round 38. `public/account-delete.html` now says that Amplitude analytics events already sent are not deleted by that step, matching the policy.
