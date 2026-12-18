"""Exports Overture Maps places around Chhatrapati Sambhajinagar as directory rows.

Needs Python 3.10+ with duckdb (pip install duckdb); not an app dependency.
  python tools/overture-places.py out.json [release]   e.g. release 2026-12-16.0
Then: node tools/city-directory.mjs --overture out.json
Rows keep Overture's own name, phone, site and address; nothing is filled in by hand.
Licence: Overture places are CDLA-Permissive-2.0, with some source records under
Apache-2.0 (Foursquare) or CC0 (AllThePlaces). Each row records its source datasets.
"""
import json
import re
import sys
import urllib.request

import duckdb

BBOX = (75.10, 19.65, 75.59, 20.10)  # xmin, ymin, xmax, ymax; matches city-directory.mjs
MIN_CONFIDENCE = 0.5
# Some records carry only a Persian, Urdu or other name; keep names a local reader can use.
READABLE = re.compile('[A-Za-z\u0900-\u097F]')

# taxonomy.primary first, then basic_category. Anything unlisted is skipped.
BY_CAT = {
    'police_station': 'police', 'fire_station': 'fire', 'ambulance_or_ems_service': 'ambulance',
    'towing_service': 'tow', 'tire_shop': 'puncture',
    'tire_dealer_and_repair': 'puncture', 'automotive_repair': 'garage', 'automotive_service': 'garage',
    'motorcycle_repair': 'garage', 'gas_station': 'fuel', 'ev_charging_station': 'fuel',
    'train_station': 'railway', 'bus_station': 'bus', 'airport': 'transit', 'taxi_or_ride_share_service': 'transit',
    'atm': 'atm', 'parking': 'parking', 'public_toilet': 'toilet', 'drinking_water_dispenser': 'water',
    'hospital': 'hospital', 'pharmacy_and_drug_store': 'pharmacy', 'pharmacy': 'pharmacy',
    'blood_and_plasma_donation_center': 'clinic', 'mobile_phone_store': 'shop', 'grocery_store': 'shop',
    'indian_grocery_store': 'shop', 'produce_store': 'shop', 'patisserie_cake_shop': 'food',
    'hotel': 'lodging', 'lodging': 'lodging', 'hostel': 'lodging', 'lodge': 'lodging', 'motel': 'lodging',
}
BY_BASIC = {
    'hospital': 'hospital', 'dental_clinic': 'clinic', 'health_care': 'clinic', 'specialized_health_care': 'clinic',
    'diagnostics_imaging_or_lab_service': 'clinic', 'medical_service': 'clinic', 'outpatient_care_facility': 'clinic',
    'pediatric_clinic': 'clinic', 'vision_or_eye_care_clinic': 'clinic', 'reproductive_perinatal_and_womens_care': 'clinic',
    'physical_medicine_and_rehabilitation': 'clinic', 'behavioral_or_mental_health_clinic': 'clinic', 'surgery': 'clinic',
    'complementary_and_alternative_medicine': 'clinic', 'pharmacy_and_drug_store': 'pharmacy',
    'restaurant': 'food', 'casual_eatery': 'food', 'cafe': 'food', 'fast_food_restaurant': 'food',
    'coffee_shop': 'food', 'smoothie_juice_bar': 'food', 'non_alcoholic_beverage_venue': 'food', 'food_and_drink': 'food',
    'hotel': 'lodging', 'lodging': 'lodging', 'atm': 'atm', 'gas_station': 'fuel',
    'convenience_store': 'shop', 'department_store': 'shop', 'shopping_mall': 'shop', 'warehouse_club_store': 'shop',
    'hardware_home_and_garden_store': 'shop', 'vehicle_parts_store': 'shop', 'police_station': 'police',
    'public_transit_facility_or_service': 'transit',
}


def latest_release():
    with urllib.request.urlopen('https://stac.overturemaps.org/catalog.json', timeout=30) as res:
        return json.load(res)['latest']


def main():
    out = sys.argv[1]
    release = sys.argv[2] if len(sys.argv) > 2 else latest_release()
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region='us-west-2';")
    xmin, ymin, xmax, ymax = BBOX
    rows = con.execute(f"""
      SELECT id, names.primary, taxonomy.primary, basic_category, confidence, operating_status,
        ST_Y(geometry), ST_X(geometry), phones, websites, addresses[1].freeform,
        list_distinct([s.dataset FOR s IN sources]), list_distinct([s.license FOR s IN sources])
      FROM read_parquet('s3://overturemaps-us-west-2/release/{release}/theme=places/type=place/*', hive_partitioning=1)
      WHERE bbox.xmin BETWEEN {xmin} AND {xmax} AND bbox.ymin BETWEEN {ymin} AND {ymax}
    """).fetchall()
    places, skipped = [], {'closed': 0, 'low_confidence': 0, 'category': 0, 'no_name': 0}
    licenses = {}
    for (gid, name, cat, basic, conf, status, lat, lng, phones, sites, addr, datasets, lic) in rows:
        kind = BY_CAT.get(cat) or BY_BASIC.get(basic)
        if status and status != 'open':
            skipped['closed'] += 1
        elif not kind:
            skipped['category'] += 1
        elif (conf or 0) < MIN_CONFIDENCE:
            skipped['low_confidence'] += 1
        elif not name or not READABLE.search(name):
            skipped['no_name'] += 1
        else:
            for item in lic:
                licenses[item] = licenses.get(item, 0) + 1
            places.append({
                'id': gid, 'name': name.strip(), 'kind': kind, 'cat': cat or basic, 'conf': round(conf, 2),
                'lat': round(lat, 6), 'lng': round(lng, 6),
                'phone': (phones or [''])[0], 'website': next((s for s in sites or [] if len(s) <= 120), ''), 'address': addr or '',
                'datasets': [d for d in datasets if d != 'Overture'],
            })
    meta = {'release': release, 'bbox': BBOX, 'minConfidence': MIN_CONFIDENCE, 'scanned': len(rows),
            'kept': len(places), 'skipped': skipped, 'licenses': licenses}
    with open(out, 'w', encoding='utf-8') as fh:
        json.dump({'meta': meta, 'places': places}, fh, ensure_ascii=False)
    print(json.dumps(meta, indent=1))


if __name__ == '__main__':
    main()
