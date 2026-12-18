#!/usr/bin/env python3
"""Extract Overture Maps places around Chhatrapati Sambhajinagar into places-extra.json.

Reads only the parquet row groups whose bbox statistics overlap the city box: about 55 MB
of downloads per run instead of the ~13 GB places theme. Needs the duckdb Python package,
installed into a temp folder (never into the project):

  python -m pip install --target "%TEMP%/ovt/py" duckdb
  python tools/overture-places-extra.py --py "%TEMP%/ovt/py"

Options: --release 2026-12-16.0 (default: newest under s3://overturemaps-us-west-2/release/),
--cache DIR (default %TEMP%/ovt, holds duckdb extensions and the raw extract),
--refresh to download the raw extract again.

Output: mobile/app/src/main/assets/places-extra.json, compact UTF-8
{"p":[{"i":"ov/<gers id>","n":name,"la":lat,"lo":lng,"t":ServiceKind,"a"?,"p"?,"h"?}]}
Rows that already exist in src/assets/csn-directory.json (same kind, matching name, close by)
are dropped. Data: Overture Maps Foundation places, CDLA-Permissive-2.0, with some source
records under Apache-2.0 or CC0-1.0. See docs/overture.md.
"""
import argparse
import json
import math
import os
import re
import sys
import tempfile
import time
import unicodedata
import urllib.request

CENTER = (19.8762, 75.3433)
IXU = (19.8627, 75.3981)  # Chhatrapati Sambhajinagar (Chikalthana) airport terminal
RADIUS_KM = 18.0
MIN_CONFIDENCE = 0.6
BUCKET = "overturemaps-us-west-2"
S3_HTTP = f"https://{BUCKET}.s3.us-west-2.amazonaws.com"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "mobile", "app", "src", "main", "assets", "places-extra.json")
OSM_DIR = os.path.join(ROOT, "src", "assets", "csn-directory.json")

# Overture taxonomy.primary -> ServiceKind, built from the categories actually present in the
# city extract (release 2026-12-16.0). Checked first, so a precise leaf wins.
KIND_BY_PRIMARY = {
    "police_station": "police",
    "fire_station": "fire",
    "ambulance_or_ems_service": "ambulance",
    "hospital": "hospital", "emergency_department": "hospital",
    "pharmacy": "pharmacy",
    "doctors_office": "clinic", "family_practice": "clinic", "pediatric_clinic": "clinic",
    "outpatient_care_facility": "clinic", "surgery_center": "clinic", "maternity_center": "clinic",
    "gas_station": "fuel", "fueling_station": "fuel", "ev_charging_station": "fuel",
    "automotive_repair": "garage", "engine_repair_service": "garage", "auto_body_shop": "garage",
    "motorcycle_repair": "garage", "automotive_service": "garage", "auto_glass_service": "garage",
    "tire_shop": "puncture", "tire_dealer_and_repair": "puncture", "tire_repair_shop": "puncture",
    "towing_service": "tow", "roadside_assistance": "tow",
    "train_station": "railway",
    "bus_station": "bus",
    "public_transit_facility_or_service": "transit", "airport": "transit",
    "atm": "atm",
    "public_toilet": "toilet",
    "drinking_water_dispenser": "water",
    "hotel": "lodging", "lodge": "lodging", "lodging": "lodging", "hostel": "lodging",
    "guest_house": "lodging", "bed_and_breakfast": "lodging", "resort": "lodging", "motel": "lodging",
    "bakery": "food", "dessert_shop": "food", "sweet_shop": "food", "diner": "food",
    "sandwich_shop": "food", "food_court": "food", "food_truck_stand": "food", "tea_room": "food",
    "cafe": "food", "coffee_shop": "food", "smoothie_juice_bar": "food", "fast_food_restaurant": "food",
    "patisserie_cake_shop": "food",
    "grocery_store": "shop", "indian_grocery_store": "shop", "convenience_store": "shop",
    "supermarket": "shop", "department_store": "shop", "shopping_mall": "shop",
    "warehouse_club_store": "shop", "superstore": "shop", "discount_store": "shop",
    "mobile_phone_store": "shop", "auto_parts_store": "shop",
    "produce_store": "shop", "wholesale_grocer": "shop",
}
# Fallback on basic_category when the leaf is not listed above.
KIND_BY_BASIC = {
    "restaurant": "food", "fast_food_restaurant": "food", "casual_eatery": "food",
    "cafe": "food", "coffee_shop": "food", "smoothie_juice_bar": "food",
    "non_alcoholic_beverage_venue": "food",
    "hospital": "hospital", "emergency_department": "hospital",
    "dental_clinic": "clinic", "specialized_health_care": "clinic", "pediatric_clinic": "clinic",
    "vision_or_eye_care_clinic": "clinic", "reproductive_perinatal_and_womens_care": "clinic",
    "primary_care_or_general_clinic": "clinic", "surgery": "clinic", "outpatient_care_facility": "clinic",
    "pharmacy_and_drug_store": "pharmacy",
    "gas_station": "fuel", "fueling_station": "fuel",
    "vehicle_service": "garage",
    "hotel": "lodging", "lodging": "lodging", "resort": "lodging",
    "atm": "atm", "police_station": "police", "fire_station": "fire",
    "train_station": "railway", "airport": "transit", "convenience_store": "shop",
    "shopping_mall": "shop", "department_store": "shop", "warehouse_club_store": "shop",
}
# Leaves under a mapped basic_category that are not a service a stranded traveller wants.
EXCLUDE_PRIMARY = {
    "internet_cafe", "candy_store", "cupcake_shop", "ice_cream_shop",
    "car_wash", "auto_detailing", "holiday_rental_home", "veterinarian",
    "laboratory_testing", "diagnostic_imaging", "radiology", "plastic_and_reconstructive_surgery",
    "cosmetic_dentistry", "hair_replacement", "refractive_surgery_or_lasik",
}
# Overture's few parking rows here are an app and a car dealer, so parking is not mapped.

# Name checks for Overture category mistakes seen in this city's data.
def RX(s):
    return re.compile(s, re.I)


HOSPITAL_NAME = RX(r"hospital|\bicu\b|medical college|\bgmch\b|\besic\b|rugnalaya|trauma|nursing home")
NOT_CARE = RX(r"path ?lab|patholog|diagnostic|scan|x-?ray|imaging|home ?health ?care|free .*surgery")
LODGING_NAME = RX(r"\b(oyo|fabhotel|treebo|lodg\w*|inn|residen\w*|rooms?|stays?|guest ?house|hostel|resort|"
                  r"suites?|palace|executive|tourist\w*|dharam?shala|bhakta ?niwas|home ?stay)\b")
EATERY_NAME = RX(r"restaurant|dhaba|biryani|kitchen|cafe|caf\u00e9|food|bhojnalaya|\bmess\b|thali|\bveg\b|"
                 r"bakery|sweets|tea house|kabab|pizza|burger|momo")
LIQUOR_NAME = RX(r"beer|\bbar\b|wine|permit room|liquor|lounge")
LODGING_CHAIN = RX(r"^(oyo|fabhotel|treebo|collection o|townhouse)\b")
GARAGE_JUNK = RX(r"pest|refrigerat|samsung|\blg\b|electronic|insurance|consultant|logistics|packers")
BUS_NAME = RX(r"\bbus\b|stand|depot|msrtc|\bs\.?t\.?\b|\bcbs\b")
RAIL_NAME = RX(r"railway|station|halt|junction|^aurangabad$")
LOCALITY_ONLY = RX(r"^[\w.]+( [\w.]+)? (nagar|colony|chowk|road|wadi|pura|peth|gaon|layout|sector)$")
JUNK_NAME = RX(r"(\w)\1{3}|\barea$|^live on\b")
SHOP_JUNK = RX(r"tractor|scooter|experience cent|showroom|cement|automobile|motors\b")

# Names that are only a category ("ATM", "Hotel"): useless to find on the ground.
GENERIC = re.compile(
    r"^(atm|hotel|restaurant|hospital|clinic|police|police station|petrol pump|garage|"
    r"parking|toilet|bus stop|medical|medical store|pharmacy|cafe|tea stall|shop|"
    r"general store|kirana|dhaba|lodge|water|tyre shop|puncture|bakery)$", re.I)


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def bbox():
    dlat = RADIUS_KM / 111.0
    dlon = RADIUS_KM / (111.32 * math.cos(math.radians(CENTER[0])))
    return CENTER[1] - dlon, CENTER[0] - dlat, CENTER[1] + dlon, CENTER[0] + dlat


def haversine_m(a, b, c, d):
    p = math.pi / 180
    h = math.sin((c - a) * p / 2) ** 2 + math.cos(a * p) * math.cos(c * p) * math.sin((d - b) * p / 2) ** 2
    return 12742000 * math.asin(math.sqrt(h))


def latest_release():
    with urllib.request.urlopen(f"{S3_HTTP}/?list-type=2&prefix=release/&delimiter=/", timeout=30) as r:
        xml = r.read().decode()
    rel = sorted(re.findall(r"<Prefix>release/([^/<]+)/</Prefix>", xml))
    if not rel:
        raise SystemExit("no Overture release found")
    return rel[-1]


def connect(cache):
    import duckdb
    con = duckdb.connect()
    con.execute("SET extension_directory=?", [os.path.join(cache, "ext")])
    con.execute("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")
    return con


def extract(con, release, raw_path):
    """Copy every place in the bbox to a local parquet file, reading only overlapping row groups."""
    xmin, ymin, xmax, ymax = bbox()
    glob = f"s3://{BUCKET}/release/{release}/theme=places/type=place/*.parquet"
    t = time.time()
    # Footers only (a few MB): which files hold a row group overlapping the box.
    hits = con.execute(f"""
        WITH s AS (
          SELECT file_name, row_group_id,
            max(CASE WHEN path_in_schema='bbox, xmin' THEN TRY_CAST(stats_min AS DOUBLE) END) AS x0,
            max(CASE WHEN path_in_schema='bbox, xmax' THEN TRY_CAST(stats_max AS DOUBLE) END) AS x1,
            max(CASE WHEN path_in_schema='bbox, ymin' THEN TRY_CAST(stats_min AS DOUBLE) END) AS y0,
            max(CASE WHEN path_in_schema='bbox, ymax' THEN TRY_CAST(stats_max AS DOUBLE) END) AS y1
          FROM parquet_metadata('{glob}')
          WHERE path_in_schema IN ('bbox, xmin','bbox, xmax','bbox, ymin','bbox, ymax')
          GROUP BY ALL)
        SELECT file_name, count(*) FROM s
        WHERE x1 >= {xmin} AND x0 <= {xmax} AND y1 >= {ymin} AND y0 <= {ymax}
        GROUP BY ALL ORDER BY 1""").fetchall()
    log(f"footers read in {time.time() - t:.0f}s; overlapping row groups: {hits}")
    if not hits:
        raise SystemExit("no row groups overlap the bbox")
    # duckdb skips row groups by the same bbox statistics, so only the hits are fetched.
    # Places are points, so the bbox centre is the point (no spatial extension needed).
    con.execute(f"""
        COPY (
          SELECT id, names, taxonomy, basic_category, confidence, operating_status,
                 addresses, phones, websites, brand, sources,
                 (bbox.ymin + bbox.ymax) / 2 AS lat, (bbox.xmin + bbox.xmax) / 2 AS lng
          FROM read_parquet(?)
          WHERE bbox.xmin <= {xmax} AND bbox.xmax >= {xmin}
            AND bbox.ymin <= {ymax} AND bbox.ymax >= {ymin}
        ) TO '{raw_path}' (FORMAT parquet)""", [[h[0] for h in hits]])
    log(f"raw extract written in {time.time() - t:.0f}s: {raw_path}")


def norm_name(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\b(the|shri|shree|sri|and|pvt|ltd|private|limited)\b", " ", s)
    return re.sub(r"[^a-z0-9]+", "", s)


def kind_for(tax, basic):
    primary = (tax or {}).get("primary")
    if primary in EXCLUDE_PRIMARY:
        return None, primary
    if primary in KIND_BY_PRIMARY:
        return KIND_BY_PRIMARY[primary], primary
    if basic in KIND_BY_BASIC:
        return KIND_BY_BASIC[basic], primary or basic
    return None, primary or basic


def clean_phone(phones):
    """First phone that is a full Indian number; never a short code like 100/108/112."""
    for raw in phones or []:
        p = re.sub(r"[\s\-().]", "", str(raw))
        if p.startswith("0091"):
            p = "+91" + p[4:]
        elif p.startswith("91") and len(p) == 12:
            p = "+" + p
        elif p.startswith("0") and len(p) == 11:
            p = "+91" + p[1:]
        elif len(p) == 10 and p[0] in "6789":
            p = "+91" + p
        if not re.fullmatch(r"\+91\d{10}", p):
            continue
        local = p[3:]
        # Mobiles start 6-9; landlines carry an STD code (Aurangabad is 0240), never 0/1.
        if local[0] in "01" or len(set(local)) <= 2:
            continue
        return p
    return None


def clean_address(addrs):
    for a in addrs or []:
        parts = [a.get("freeform"), a.get("locality")]
        s = ", ".join(dict.fromkeys(x.strip() for x in parts if x and x.strip()))
        if s:
            return s[:140]
    return None


def refine(kind, name, primary):
    """Fix or drop rows whose Overture category disagrees with an unmistakable name."""
    name = re.sub(r"\s*\|.*$", "", name).strip(" \"'.,-")  # SEO tails: "Dr X | Top Physician in ..."
    if len(name) < 3 or GENERIC.match(name) or LOCALITY_ONLY.match(name) or JUNK_NAME.search(name):
        return None, name
    if kind in ("food", "lodging") and LIQUOR_NAME.search(name):
        return None, name
    if LODGING_CHAIN.search(name):
        return "lodging", name
    if kind == "lodging" and EATERY_NAME.search(name) and not LODGING_NAME.search(name):
        return "food", name
    if kind in ("hospital", "clinic") and NOT_CARE.search(name):
        return None, name
    if kind == "hospital" and not HOSPITAL_NAME.search(name):
        return "clinic", name
    if kind == "ambulance" and (not re.search(r"(?i)ambulance", name) or re.search(r"(?i)\bair\b", name)):
        return None, name
    if kind == "garage" and (GARAGE_JUNK.search(name) or (re.search(r"(?i)showroom", name)
                                                          and not re.search(r"(?i)service", name))):
        return None, name
    if kind == "bus" and not BUS_NAME.search(name):
        return None, name
    if kind == "railway" and re.search(r"(?i)bus stand", name):
        return "bus", name
    if kind == "railway" and not RAIL_NAME.search(name):
        return None, name
    if kind == "transit" and not re.search(r"(?i)airport|metro|bus|station", name):
        return None, name  # tour operators, and the airport again under a foreign-language name
    if kind == "shop" and SHOP_JUNK.search(name):
        return None, name
    return kind, name


def misplaced(kind, name, la, lo):
    """Rows named after the airport but pinned elsewhere (ticket offices, bad geocodes)."""
    return kind == "transit" and re.search(r"(?i)airport", name) and haversine_m(la, lo, *IXU) > 2000


def select(con, raw_path):
    rows = con.execute(f"SELECT * FROM '{raw_path}'").fetchall()
    cols = [d[0] for d in con.description]
    stats = {"raw": len(rows), "outside_radius": 0, "closed": 0, "unmapped": 0, "excluded": 0,
             "low_confidence": 0, "no_name": 0, "name_check_dropped": 0, "name_check_moved": 0}
    picked = []
    for r in rows:
        d = dict(zip(cols, r))
        if haversine_m(CENTER[0], CENTER[1], d["lat"], d["lng"]) > RADIUS_KM * 1000:
            stats["outside_radius"] += 1
            continue
        if d["operating_status"] and d["operating_status"] != "open":
            stats["closed"] += 1
            continue
        kind, cat = kind_for(d["taxonomy"], d["basic_category"])
        if kind is None:
            stats["excluded" if cat in EXCLUDE_PRIMARY else "unmapped"] += 1
            continue
        if d["confidence"] is None or d["confidence"] < MIN_CONFIDENCE:
            stats["low_confidence"] += 1
            continue
        name = re.sub(r"\s+", " ", ((d["names"] or {}).get("primary") or "")).strip()
        if not name:
            stats["no_name"] += 1
            continue
        new_kind, name = refine(kind, name, (d["taxonomy"] or {}).get("primary"))
        if new_kind is None or misplaced(new_kind, name, d["lat"], d["lng"]):
            stats["name_check_dropped"] += 1
            continue
        if new_kind != kind:
            stats["name_check_moved"] += 1
        picked.append((d, new_kind, name))
    return picked, stats


def cell(la, lo):
    return int(round(la * 100)), int(round(lo * 100))


def near(store, n, t, la, lo, metres):
    k = cell(la, lo)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            for n2, t2, la2, lo2 in store.get((k[0] + dy, k[1] + dx), ()):
                if t2 != t:
                    continue
                dist = haversine_m(la, lo, la2, lo2)
                if n == n2 and dist <= metres * 2:
                    return True
                if dist <= metres and min(len(n), len(n2)) > 4 and (n in n2 or n2 in n):
                    return True
    return False


def dedupe(picked):
    """Drop rows already in the OSM city directory, then Overture's own near-duplicates."""
    osm = {}
    if os.path.exists(OSM_DIR):
        with open(OSM_DIR, encoding="utf-8") as f:
            for p in json.load(f).get("p", []):
                osm.setdefault(cell(p["la"], p["lo"]), []).append((norm_name(p["n"]), p["t"], p["la"], p["lo"]))
    picked.sort(key=lambda x: -x[0]["confidence"])  # keep the most confident copy
    seen, out, dup_osm, dup_self = {}, [], 0, 0
    by_phone, airports = set(), []
    for d, kind, name in picked:
        n = norm_name(name) or name.lower()
        phone = clean_phone(d["phones"])
        is_airport = (d["taxonomy"] or {}).get("primary") == "airport"
        if near(osm, n, kind, d["lat"], d["lng"], 150):
            dup_osm += 1
        elif near(seen, n, kind, d["lat"], d["lng"], 120) or (phone and (n, phone) in by_phone):
            dup_self += 1
        elif is_airport and any(haversine_m(d["lat"], d["lng"], a, b) < 3000 for a, b in airports):
            dup_self += 1
        else:
            seen.setdefault(cell(d["lat"], d["lng"]), []).append((n, kind, d["lat"], d["lng"]))
            if phone:
                by_phone.add((n, phone))
            if is_airport:
                airports.append((d["lat"], d["lng"]))
            out.append((d, kind, name))
    return out, {"dup_osm": dup_osm, "dup_self": dup_self}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--release")
    ap.add_argument("--cache", default=os.path.join(tempfile.gettempdir(), "ovt"))
    ap.add_argument("--py", help="folder holding the duckdb package")
    ap.add_argument("--refresh", action="store_true")
    ap.add_argument("--out", default=OUT)
    a = ap.parse_args()
    if a.py:
        sys.path.insert(0, a.py)
    os.makedirs(a.cache, exist_ok=True)
    release = a.release or latest_release()
    raw = os.path.join(a.cache, f"places-{release}-raw.parquet").replace("\\", "/")
    con = connect(a.cache)
    if a.refresh or not os.path.exists(raw):
        extract(con, release, raw)
    picked, stats = select(con, raw)
    out, dstats = dedupe(picked)
    stats.update(dstats)

    # A number shared by many rows is a brand call centre (often another state), not the place.
    phone_use = {}
    for d, kind, name in out:
        ph = clean_phone(d["phones"])
        if ph:
            phone_use[ph] = phone_use.get(ph, 0) + 1
    places, counts, licenses = [], {}, {}
    for d, kind, name in sorted(out, key=lambda x: (x[1], x[2].lower(), x[0]["id"])):
        p = {"i": "ov/" + d["id"], "n": name[:90], "la": round(d["lat"], 6), "lo": round(d["lng"], 6), "t": kind}
        addr = clean_address(d["addresses"])
        if addr:
            p["a"] = addr
        ph = clean_phone(d["phones"])
        if ph and phone_use[ph] < 3 and kind != "atm":
            p["p"] = ph
        places.append(p)
        counts[kind] = counts.get(kind, 0) + 1
        for s in d["sources"] or []:
            key = f'{s.get("dataset")} ({s.get("license") or "?"})'
            licenses[key] = licenses.get(key, 0) + 1
    doc = {
        "v": 1, "c": "Chhatrapati Sambhajinagar",
        "source": "Overture Maps Foundation, places theme",
        "release": release,
        "license": "CDLA-Permissive-2.0; some source records Apache-2.0 or CC0-1.0",
        "attribution": "© Overture Maps Foundation, overturemaps.org. Source licenses in licenses/overture/",
        "via": "tools/overture-places-extra.py, bbox row-group reads of s3://overturemaps-us-west-2",
        "center": {"lat": CENTER[0], "lng": CENTER[1]}, "radiusM": int(RADIUS_KM * 1000),
        "minConfidence": MIN_CONFIDENCE, "n": len(places), "counts": dict(sorted(counts.items())),
        "sources": dict(sorted(licenses.items(), key=lambda x: -x[1])),
        "p": places,
    }
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    with open(a.out, "w", encoding="utf-8", newline="\n") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    log("stats:", json.dumps(stats))
    log("counts:", json.dumps(doc["counts"]), "total", len(places))
    log("source records:", json.dumps(doc["sources"]))
    log("wrote", a.out, os.path.getsize(a.out), "bytes")


if __name__ == "__main__":
    main()
