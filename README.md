# SOS Road

An Android safety app for Chhatrapati Sambhajinagar. Hold SOS for 3 seconds and it alerts nearby SOS Road phones over Bluetooth and Wi-Fi (no mobile signal needed), texts your SOS contacts your location, and takes 5 photos (back and front) plus 10 s of audio. That evidence goes to every connected phone, small preview first, and receivers keep it with a SHA-256 manifest so investigators can check it wasn't altered. Nearby shows 3,872 places on a map that works fully offline.

Install: download the latest `SOS-Road.apk` from Releases, or build from `mobile/` (see `AGENTS.md`).

## Measured on an OPPO CPH2421 (Android, PowerVR GE8320)

| | Expo build | Native build |
|---|---|---|
| APK size | 71.5 MB | 11.4 MB for 64- and 32-bit phones (8.2 MB for 64-bit only) |
| Cold start, median of 7 | 932 ms | 845 ms (first frame drawn at ~330–410 ms) |
| Map sheet, janky frames | 148 of 208 (71%) | 7 of 454 (1.5%) |
| Places on the map | 323 | 3,872 (2,629 with a phone number) |
| SOS packet over the radio | — | 123 bytes |
| Simulated relay, 35 ms per hop | — | 43 ms direct, 82 ms via one relay |
| Real phones, OPPO CPH2421 ↔ Xiaomi 220733SI | — | round trip 180–317 ms (5 pings); SOS acknowledged in 55–57 ms |
| Evidence to a nearby phone (5 photos + 10 s audio) | — | 8 files, all SHA-256 verified on arrival; first file 2.5 s after SOS |
| Receiver with screen off and app closed | — | SOS notification arrived; evidence saved in Settings → Saved incidents |

Receiving phone needs "Alert nearby phones" on and keeps a small "Listening for SOS nearby" notification while it listens in the background.

Not measured yet: relay across three physical phones, battery use over a day.

## Demo without a second phone

Home → Practice → Start practice, then hold the blue button. It runs the real SOS flow, sends nothing, and simulates three phones relaying the alert, with timing and bytes on screen.

## Data

Map © OpenStreetMap contributors (ODbL), OpenFreeMap, OpenMapTiles. Places © OpenStreetMap contributors (ODbL) and © Overture Maps Foundation, overturemaps.org (CDLA-Permissive-2.0, with Foursquare rows under Apache-2.0 and AllThePlaces rows under CC0). Licence texts are in `mobile/app/src/main/assets/licenses/`. Listed phone numbers are not verified.
