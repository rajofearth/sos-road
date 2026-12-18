# Overture places for Chhatrapati Sambhajinagar

`mobile/app/src/main/assets/places-extra.json` adds about 1,840 named places from Overture Maps to the OpenStreetMap city directory. `tools/overture-places-extra.py` builds it.

## Rebuild

```sh
python -m pip install --target "%TEMP%/ovt/py" duckdb
python tools/overture-places-extra.py --py "%TEMP%/ovt/py"            # newest release
python tools/overture-places-extra.py --py "%TEMP%/ovt/py" --release 2026-12-16.0 --refresh
```

The script reads parquet footers, then only the row groups whose bbox statistics overlap the city. In release 2026-12-16.0 that is 3 row groups in a single file, about 55 MB downloaded, compared with 13 GB for the whole places theme. The raw extract and duckdb extensions are cached in `%TEMP%/ovt`. Rerun it whenever `src/assets/csn-directory.json` changes, because duplicates are removed by comparing against that file.

## Format

`{"p":[{"i":"ov/<GERS id>","n":name,"la":lat,"lo":lng,"t":ServiceKind,"a":address?,"p":phone?}]}`. The file also holds `release`, `counts`, `sources`, `license` and `attribution` fields. `h` (hours) is never set because Overture places have no opening hours field.

## What is kept

- Places within 18 km of 19.8762, 75.3433.
- Places with `operating_status` open or missing. Closed places are dropped.
- Places with Overture `confidence` of 0.6 or more. Confidence says how sure Overture is that the place exists.
- Places with a category mapped to a ServiceKind. `taxonomy.primary` is checked first, then `basic_category` as a fallback.
- Name checks catch category mistakes that showed up in this city's data:
  - "hospital" rows without hospital, ICU, nursing home or similar in the name become `clinic`.
  - "lodging" rows that are clearly restaurants become `food`. OYO, FabHotel and Treebo rows become `lodging`.
  - These rows are dropped: labs and scan centres, bars and permit rooms, a parking app, logistics firms tagged as ambulances, tour operators tagged as transit, the airport pinned at the wrong spot, and names that are only a locality or a category word.
- Phones must be full +91 numbers. Short codes such as 100, 108 and 112 are never kept as a place phone. Phones shared by 3 or more rows are dropped because they are brand call centres, often in another state. ATM rows carry no phone.
- Duplicates are dropped when the same kind and a matching name sit close together: within 150 m of an OSM directory row, or within 120 m of another Overture row (240 m for an exact name match). Rows with the same name and phone are also treated as duplicates.

## Quality and limits

- Categories come from Meta, Microsoft, Foursquare and others, and they are noisier than OSM. A sample review after the fixes looked right for police, hospital, pharmacy, fuel, ATM, puncture and food. `garage` still includes some car dealerships with workshops. `shop` is mostly grocery, kirana, supermarkets and mobile-phone stores.
- Coverage is thin where it matters most. There are 11 police stations or chowkis, and no fire station or usable ambulance rows survive the filters. Do not rely on this file for emergency numbers. Phones here are business numbers that Overture took from its sources and were not checked by calling them.
- Some names keep SEO text, such as "Cancer Specialist in Aurangabad - …". Tails after a `|` are cut.
- Overture has no toilet, drinking water or parking data for this city worth shipping.

## License

Overture places are CDLA-Permissive-2.0. Some source records are Apache-2.0 (Foursquare, which requires its NOTICE file) or CC0-1.0 (AllThePlaces). The license texts and notices are in `mobile/app/src/main/assets/licenses/overture/`. Show "© Overture Maps Foundation, overturemaps.org" next to these places, for example in the app's data credits. Rows are not mixed with OSM data. They are only matched against OSM to skip duplicates, so this file stays outside ODbL.
