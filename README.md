# SOS Road

SOS Road is an Android safety app for Chhatrapati Sambhajinagar. When someone is in trouble, holding the SOS button for 3 seconds asks for help from the people around them and their own contacts. It works without mobile signal or internet between phones in range.

It is made for three groups:
- People who need help on the road, at home or anywhere in the city.
- Their family and friends, whose phones can receive the SOS alert and the photos and audio that come with it.
- Investigators, who can check the saved evidence on a receiving phone and see whether each file is unchanged.

## Install

1. Download `SOS-Road.apk` from the [latest release](https://github.com/rajofearth/sos-road/releases/latest).
2. Open it on an Android 7.0 or newer phone and allow installing unknown apps when asked.
3. If an older SOS Road build from a different signing key is installed, uninstall it first. Uninstalling deletes the app's saved contacts and incidents.

## First launch

The app asks for:
- Your name (shown on the SOS and to nearby phones).
- One SOS contact to text, or you can skip and add one later.
- Permissions: location, notifications, nearby devices (Bluetooth and Wi-Fi), camera and microphone.

After setup, keep **Text contacts automatically** or **Alert nearby phones** on depending on how you want the alert to go out. **Alert nearby phones** is what lets your phone hear SOS alerts from other phones while the screen is off or the app is closed.

## In an emergency

Hold the big red SOS button for 3 seconds (the hold time can be changed in Settings).

- **Nearby phones:** every phone with SOS Road and nearby listening on, in Bluetooth and Wi-Fi range, gets your alert with your name, location if available, and battery. No mobile signal is needed.
- **SOS contacts:** if **Text contacts automatically** is on, your phone texts your contacts for you. Otherwise Messages opens with the text ready to send. Add contacts in **Contacts** and send a test text beforehand to check the number.
- **Photos and audio:** the phone takes 5 photos (3 rear, 2 front) and records 10 seconds of audio. If **Record photo and audio** is on, those files are sent to every connected phone. Receivers save them under **Settings → Saved incidents** with the sender, time, location and a SHA-256 check of each file.
- **While SOS is on:** the screen shows what each channel actually confirmed (nearby phones reached, texts sent, GPS fix, evidence sent). You can call the emergency number, share your location, or tap **I'm safe** to end the alert. If GPS arrives late, the app sends the updated location once.

To be reachable by other phones you must be running the app and have **Alert nearby phones** on.

## Nearby map

**Nearby** shows an offline map of Chhatrapati Sambhajinagar with roads, buildings and 3,872 places: hospitals, police, pharmacy, repair, fuel, food, hotels and more. Search by name, filter by category, tap a place for directions, call or share. Everything is bundled in the app and works without internet.

Phone numbers come from OpenStreetMap and Overture Maps and are not verified. Use the **Call** button only after checking the number; contacts shows a warning when a +91 country code is missing.

## Receiving alerts and evidence

For a phone to receive SOS alerts and evidence:
- SOS Road must be installed.
- **Settings → Alert nearby phones** must be on, with permissions granted.
- Bluetooth must be on.
- Android shows a small notification: **Listening for SOS nearby**. That notification means the phone is listening; its background listener keeps working with the screen off or the app closed.

Received SOS alerts come in as a notification. Received evidence is listed under **Settings → Saved incidents → Received from nearby phones**. Each file is checked against the sender's SHA-256 fingerprint and can be exported to share with police or a lawyer.

## Practice mode

**Home → Practice → Start practice** runs the whole SOS flow on one phone while simulating three phones relaying the alert. It sends nothing, texts nobody and calls nobody. It is the way to demo the app without another phone.

## Settings

- **Text contacts automatically:** send SMS in the background without opening Messages.
- **Alert nearby phones:** listen for and send SOS over Bluetooth and Wi-Fi. Shows the listening notification.
- **Record photo and audio:** take 5 photos and 10 seconds of audio on SOS, sent to nearby phones.
- **Hold time:** how long SOS must be held; stops pocket presses.
- **Emergency number:** default 112 (police, fire, ambulance in India); can be changed.
- **Location access:** include GPS in every SOS.
- **Show me to nearby phones:** off by default; shows your live location on nearby phones' map while SOS listening is on.
- **Saved incidents:** your own incidents and evidence received from other phones.
- **Language:** English, हिंदी, मराठी.

## Privacy

- No account, no sign-up, no ads, no analytics.
- The map and places are bundled; normal use needs no internet.
- SOS alerts and evidence go directly from phone to phone over Bluetooth and Wi-Fi. They are not uploaded to any server.
- SMS goes through your mobile network like any other text.
- Evidence stays in the app's private storage and is not backed up. You can delete it per incident in Saved incidents.
- During an SOS, every connected SOS Road phone in range receives the alert and evidence. That is the point of the app.

## Limits

- Tested only on an OPPO CPH2421 and a Xiaomi 220733SI.
- Works without mobile signal between nearby phones, but not without one of them: an alert only reaches phones in Bluetooth/Wi-Fi range.
- A receiving phone must have the app installed with **Alert nearby phones** on. Some phone brands may stop background listening to save battery; that has not been tested on every brand.
- Relaying across three real phones and battery use over a full day have not been measured yet.
- The APK is signed with a local build key, not a Play Store release key.
- Listed phone numbers and places come from open map data and can be wrong or out of date.

## Build from source

The app lives in `mobile/` and is written in Kotlin. Build commands and architecture are in [AGENTS.md](AGENTS.md). Scripts in `tools/` rebuild the bundled map and place data, icons, and measurements.

## License

SOS Road is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, version 3. It comes with no warranty. See [LICENSE](LICENSE). Copyright (C) 2026 SOS Road contributors.

Bundled map data, place data and Material icons stay under their own licenses listed in `mobile/app/src/main/assets/licenses/`.

## Data

Map © OpenStreetMap contributors (ODbL), OpenFreeMap, OpenMapTiles. Places © OpenStreetMap contributors (ODbL) and © Overture Maps Foundation, overturemaps.org (CDLA-Permissive-2.0, with Foursquare rows under Apache-2.0 and AllThePlaces rows under CC0). Licence texts are in `mobile/app/src/main/assets/licenses/`. Listed phone numbers are not verified.
