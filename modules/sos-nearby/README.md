# sos-nearby (local Expo module)

`SosNearby` is a local Expo Module (Android/Kotlin) that wraps
[Google Nearby Connections](https://developers.google.com/nearby/connections/overview)
so JavaScript can advertise + discover, track nearby peers, exchange small JSON
messages, and keep a foreground service alive. It is designed for an offline SOS
app: nearby phones exchange alerts with **no internet**.

## Requirements

This module contains native code, so it is **not available in Expo Go**. You must
generate native projects and build a development build:

```bash
npx expo prebuild --clean
npx expo run:android        # or: eas build --profile development
```

`expo prebuild` regenerates `android/` from `app.json`; never edit `android/` by
hand. The module is picked up by Expo autolinking from this folder.

## Permissions

Permissions are declared in the app's `app.json` (not in this module):

- `BLUETOOTH_ADVERTISE`, `BLUETOOTH_CONNECT`, `BLUETOOTH_SCAN`
- `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `ACCESS_BACKGROUND_LOCATION`
- `NEARBY_WIFI_DEVICES`, `ACCESS_WIFI_STATE`, `CHANGE_WIFI_STATE`
- `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_CONNECTED_DEVICE`, `FOREGROUND_SERVICE_LOCATION`
- `POST_NOTIFICATIONS`

The foreground service uses `foregroundServiceType="connectedDevice|location"` and
the notification channel `sosroad_mesh`.

## JavaScript API

```ts
import { requireOptionalNativeModule } from 'expo';

const native = requireOptionalNativeModule('SosNearby');
```

| Method | Signature | Notes |
| --- | --- | --- |
| `isAvailable` | `() => boolean` | Play Services / Nearby reachable |
| `start` | `({ deviceId, name }) => Promise<void>` | advertises + discovers |
| `stop` | `() => Promise<void>` | stops all Nearby activity |
| `send` | `(endpointId, json) => Promise<boolean>` | `false` on failure |
| `broadcast` | `(json) => Promise<number>` | returns endpoints reached |
| `getPeers` | `() => Promise<PeerDevice[]>` | currently tracked peers |
| `setForegroundService` | `(enabled, title, text) => Promise<void>` | start/stop FGS |
| `publishFix` | `(fix) => Promise<void>` | latest local fix, attached on connect |
| `addListener` | `('onNearbyEvent', cb) => { remove() }` | JS side subscription |

### Events (`onNearbyEvent`)

Every event is a plain object with a `type` discriminator:

- `{ type: 'peerFound', peer: PeerDevice }`
- `{ type: 'peerLost', endpointId: string }`
- `{ type: 'peerFix', endpointId: string, fix: DeviceFix }`
- `{ type: 'connected', endpointId, name, deviceId }`
- `{ type: 'disconnected', endpointId: string }`
- `{ type: 'message', endpointId, envelope: object, bytes: number }`
- `{ type: 'bytes', sent: number, received: number }`
- `{ type: 'error', message: string }`

A `message` envelope is the parsed JSON object of the received UTF-8 payload;
payloads that are not valid JSON objects are dropped (no event).

## Behavior notes

- Strategy is `Strategy.P2P_CLUSTER`; service id is `com.sosroad.app.mesh`.
- Advertised endpoint name is `"<deviceId>|<name>"`; peers parse it back, with a
  synthesized identity if it is absent.
- Each byte payload is capped at **30000 bytes**. Oversized sends emit an `error`
  event and fail rather than sending. Chunking is expected in the envelope layer.
- On a successful connection the module sends its remembered `publishFix` fix to
  the new peer, which surfaces as a `peerFix` event on the other device.
- Only the module's own connect-time fix packet (`__sosNearbyFix`) surfaces as
  `peerFix`; other envelopes arrive as `message` untouched.
- A send waits for Nearby's transfer result for 5 s plus 1 s per 2000 bytes
  (20 s at the cap), then cancels the payload and reports `false`, so a send
  reported as failed does not arrive later. A disconnect fails pending sends to
  that endpoint at once.
- Reconnect retries back off 1, 2, 4 ... 32 s with up to 50% random jitter, and
  the phone with the higher device id waits an extra 3 s, so two phones that lose
  each other at the same moment do not redial in lockstep and collide.
- All Nearby callbacks are wrapped in `try/catch` and emit `error`; shared state is
  guarded by a lock plus concurrent/atomic collections.

## Direct emergency SMS (Android)

Use `src/services/directSms.ts`, not the raw functions. It sends through
`SmsManager` on the default SMS SIM without opening a messaging app.

- `directSmsCapability()` returns `ready`, `noTelephony`, `denied` or `noSim`
  and never prompts. `SEND_SMS` comes from `app.json`; the request is made by the
  JS wrapper from an explicit Settings action only.
- `sendDirectSms(batchId, token, number, message)` returns `started` or the
  reason nothing was sent (`noTelephony`, `denied`, `noSim`, `invalid`,
  `tooLong` over 10 parts, `error`). It never retries.
- `onSmsStatus` events `{ batchId, token, state, reason? }`: `sent` once every
  part left the phone, `failed` on a radio error (`noService`, `radioOff`,
  `limitExceeded` ...) or a failed carrier status report (`carrierRejected`),
  `delivered` only when every part has a positive status report. Missing or
  unreadable reports produce no event.
- Status receivers are registered at runtime and live only while the JS runtime
  does. A text sent before the app process dies keeps going, but its status is
  lost and the JS side reports `unknown`.

## Files

- `expo-module.config.json` — registers `expo.modules.sosnearby.SosNearbyModule`
- `src/SosNearbyModule.ts` — TypeScript declaration + typed helper object
- `android/src/main/java/expo/modules/sosnearby/SosNearbyModule.kt` — Expo bridge
- `android/src/main/java/expo/modules/sosnearby/NearbyEngine.kt` — Nearby logic
- `android/src/main/java/expo/modules/sosnearby/SosNearbyService.kt` — foreground service
- `android/src/main/java/expo/modules/sosnearby/DirectSms.kt` — direct emergency SMS
