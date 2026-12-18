SOS Road is a native Android app (Kotlin, no UI framework) in `mobile/`. It used to be an Expo app; that code was removed in favour of a smaller, faster native build. Do not reintroduce React Native, Expo or Compose without a reason that beats the numbers below.

## Budgets

Check these before calling a change done. `tools/measure-android.py` measures them on a connected phone.

- APK: under 10 MB (now 8.2 MB, of which the offline map is 2.7 MB and places 0.7 MB).
- Cold start: median from `python tools/measure-android.py startup` must not regress.
- Map sheet: `python tools/measure-android.py sheet --handle X LOW HIGH` under 5% janky frames.

## Commands

Run from `mobile/`:

```bash
./gradlew :app:testDebugUnitTest   # mesh protocol and relay simulation tests
./gradlew :app:assembleRelease     # app/build/outputs/apk/release/app-release.apk
adb install -r app/build/outputs/apk/release/app-release.apk
```

Release builds sign with `mobile/signing/debug.keystore` (local only, gitignored) so they install over the original app and keep users' saved contacts. Never commit a keystore.

## Layout

- `MainActivity.kt`: shell, tabs, permissions, location, lifecycle.
- `Home.kt`: the SOS hold button. `Emergency.kt`: one SOS from hold to "I'm safe" (nearby phones, texts, evidence).
- `NearbyMap.kt`, `MapStyle.kt`, `Directory.kt`: offline MapLibre map, bundled places, search.
- `Pages.kt`: contacts, settings, saved incidents, practice setup, incoming alerts.
- `Mesh*.kt`, `NearbyEngine.kt`: Google Nearby Connections relay. `MeshSim.kt` runs the same code over simulated links.
- `DirectSms.kt`, `Evidence*.kt`, `RoadData.kt`: texts, photo/audio capture, saved settings.
- `tools/`: rebuild city data (`city-map.py`, `overture-places.py` then `city-directory.mjs`), icons, measurements.

## Rules

- Every UI string goes through `tr(en, hi, mr)`.
- Practice must never send a text, place a call or reach a real phone.
- Show what a channel confirmed, never what we hope happened.
- Listed place phone numbers come from OpenStreetMap and Overture and are unverified; say so where they are shown. Keep the data credits in Settings.
