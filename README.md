# SOS Road

Android demonstration built with Expo SDK 57 and Google Nearby Connections. The app opens on SOS, with a separate dialer button, location sharing and a practice screen. Keep it in the foreground during a demo.

## Present with one phone

1. Tap **Practice**, choose **Through a relay**, then **Start rehearsal**. A sends an alert, B receives it directly and C receives it through B. The phones and delays are simulated. No SMS, calls or real SOS packets leave this rehearsal.
2. Try **Connection drops**. Only B should receive it. Try **Repeat packet** and **No GPS fix** to show the other failure paths.
3. Go back and open **Nearby**. Tap the layers icon at the right of the search field for the bundled Chhatrapati Sambhajinagar roads. Use the filter icon to pick Police and select a result. The street extract has no labels or turn-by-turn routing. Route uses the online OSRM service.
4. Show the call and SOS controls without activating them. The home SOS is real. A short press cancels. Holding to completion alerts connected phones and opens the SMS composer for selected contacts. The user must send the text. Android does not report the SMS outcome to this app.

## Present with two or three phones

Install the same ARM64 APK on each compatible Android phone. Enable Bluetooth, Wi-Fi and location, allow nearby permissions and open SOS Road on all phones. Keep them awake. Discovery can take time. Tap the connected count to see peers. The app times a ping and reply on connection. Tap the time to retest. This measures an established link, excluding discovery, setup and any human response.

Settings lets each participant opt into sharing their position between alerts. Other connected phones can see it. Explicit SOS and help requests can include location even when routine sharing is off. Check the selected contacts and full international numbers before any real use. Earlier versions could strip the country code.

Use Practice for simulated emergencies. Nearby connections automatically accept other installations. There is no trusted group or authenticated identity check. A live alert may reach bystanders and be forwarded. The app has no reliable delivery queue for disconnected receivers and no guarantee after process termination. A transfer result cannot tell you whether a person read the alert. This build is unsuitable as a sole safety system.

## Data

The city directory contains 323 places from [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), checked against OSM objects on 18 December 2026. The medical category includes clinics. Four records have listed phone numbers. Listing details and emergency capacity have not been independently verified. The app loads the directory immediately within 22 km of the city center, then attempts Overpass refresh. Failed requests leave the local directory usable. A live refresh is not guaranteed.

Roads and water come from [OpenFreeMap](https://openfreemap.org/) using [OpenMapTiles](https://openmaptiles.org/) and OpenStreetMap data. The two city extracts are distributed under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). The tile source is recorded in src/assets/csn-roads.json. To regenerate the road extract, run tools/city-roads.mjs from the repository root with curl, @mapbox/vector-tile 3 and pbf 5 available to that script. The extractor uses a fixed 4 by 4 tile area at zoom 12.

## Build and test

Use JDK 17 and the Android SDK. Expo Go cannot load the custom Nearby module. The local release variant uses a development signing key and is intended for testing.

```powershell
npm ci
npx expo prebuild --platform android
npx expo lint
npx tsc --noEmit
node --test tests/mesh.integration.mjs
$build = Join-Path $env:TEMP 'sos-sim'
npx tsc --ignoreConfig --target es2022 --module node16 --outDir $build --types node --strict tests/meshRehearsal.test.ts
node --test (Join-Path $build tests/meshRehearsal.test.js)
$env:NODE_ENV = 'production'
Set-Location android
.\gradlew.bat :app:assembleRelease -PreactNativeArchitectures=arm64-v8a
adb install -r app/build/outputs/apk/release/app-release.apk
```

The rehearsal tests check scripted outcomes. The integration tests load separate copies of the production store, relay, mesh, SOS and SMS code with in-memory radio and platform substitutes. They cover duplicate delivery, malformed coordinates, relay forwarding, disconnects, location opt-in and withdrawal, missing or stale fixes, empty recipients and SMS uncertainty. Neither suite measures physical radio latency, battery use or delivery under Android background restrictions.
