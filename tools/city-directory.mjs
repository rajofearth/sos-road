// Rebuilds mobile/app/src/main/assets/places.json from OpenStreetMap (ODbL) plus, optionally, Overture
// Maps places (CDLA-Permissive-2.0; see tools/overture-places.py). Run from the project root:
//   node tools/city-directory.mjs                    fetch OSM live via Overpass, write asset, print stats
//   node tools/city-directory.mjs --save osm.json    also keep the raw Overpass response
//   node tools/city-directory.mjs --raw osm.json     rebuild from a saved response, no network
//   node tools/city-directory.mjs --raw osm.json --overture ovt.json   add Overture places
// OSM wins when both describe one place; Overture only fills a missing phone, site or address
// (the row then carries e: 'overture'). Names, phones, sites and hours are never invented.
import { readFileSync, writeFileSync } from 'node:fs';

const OUT = 'mobile/app/src/main/assets/places.json';
const CENTER = { lat: 19.8762, lng: 75.3433 }; // directory.ts CITY_CENTER
const BBOX = [19.65, 75.10, 20.10, 75.59]; // south, west, north, east; same box as overture-places.py
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

// First match wins, so specific rules sit above broad ones. `named: false` keeps unnamed
// features (an unnamed ATM or toilet is still useful); the rest need a name, brand or operator.
const RULES = [
  { kind: 'police', named: false, test: t => t.amenity === 'police' },
  { kind: 'fire', named: false, test: t => t.amenity === 'fire_station' },
  { kind: 'ambulance', named: false, test: t => t.emergency === 'ambulance_station' },
  { kind: 'hospital', named: false, test: t => t.amenity === 'hospital' || t.healthcare === 'hospital' },
  { kind: 'clinic', test: t => ['clinic', 'doctors', 'dentist'].includes(t.amenity) ||
      ['clinic', 'doctor', 'dentist', 'centre', 'laboratory', 'physiotherapist', 'blood_donation'].includes(t.healthcare) },
  { kind: 'pharmacy', named: false, test: t => t.amenity === 'pharmacy' || t.healthcare === 'pharmacy' || t.shop === 'chemist' },
  { kind: 'tow', named: false, test: t => t.service === 'vehicle_towing' || t['service:vehicle:towing'] === 'yes' },
  { kind: 'puncture', named: false, test: t => t.shop === 'tyres' || t['service:vehicle:tyres'] === 'yes' },
  { kind: 'garage', named: false, test: t => ['car_repair', 'motorcycle_repair'].includes(t.shop) || t.amenity === 'car_repair' ||
      (['motorcycle', 'car'].includes(t.shop) && t.service === 'repair') },
  { kind: 'fuel', named: false, test: t => t.amenity === 'fuel' || t.amenity === 'charging_station' },
  { kind: 'railway', test: t => t.railway === 'station' || t.railway === 'halt' },
  { kind: 'bus', test: t => t.amenity === 'bus_station' || t.highway === 'bus_station' },
  { kind: 'transit', test: t => t.highway === 'bus_stop' || t.amenity === 'taxi' || t.aeroway === 'aerodrome' ||
      (t.public_transport === 'station' && !t.railway) },
  { kind: 'atm', named: false, test: t => t.amenity === 'atm' || (t.amenity === 'bank' && t.atm === 'yes') },
  { kind: 'lodging', test: t => ['hotel', 'guest_house', 'motel', 'hostel'].includes(t.tourism) },
  { kind: 'food', test: t => ['restaurant', 'fast_food', 'cafe', 'food_court'].includes(t.amenity) },
  { kind: 'toilet', named: false, test: t => t.amenity === 'toilets' && !['private', 'no', 'customers'].includes(t.access) },
  { kind: 'water', named: false, test: t => ['drinking_water', 'water_point'].includes(t.amenity) },
  { kind: 'parking', named: false, test: t => t.amenity === 'parking' && !['private', 'no', 'customers'].includes(t.access) },
  { kind: 'shop', test: t => ['supermarket', 'convenience', 'general', 'mall', 'department_store', 'hardware',
      'mobile_phone', 'car_parts', 'bakery', 'greengrocer', 'kiosk'].includes(t.shop) },
];
const LABELS = { police: 'Police', fire: 'Fire station', ambulance: 'Ambulance', hospital: 'Hospital',
  clinic: 'Clinic', pharmacy: 'Pharmacy', fuel: 'Fuel station', garage: 'Garage', puncture: 'Tyre shop', tow: 'Towing', atm: 'ATM', toilet: 'Toilet', water: 'Drinking water',
  parking: 'Parking' };

// One small query per filter: public Overpass servers reject a single large request.
function queries() {
  const bbox = BBOX.join(',');
  return [
    '"amenity"~"^(police|fire_station|hospital|clinic|doctors|dentist|pharmacy|car_repair|fuel|charging_station|bus_station|taxi)$"',
    '"amenity"~"^(atm|bank|restaurant|fast_food|cafe|food_court|toilets|drinking_water|water_point|parking)$"',
    'healthcare', '"emergency"="ambulance_station"',
    '"shop"~"^(chemist|tyres|car_repair|motorcycle_repair|car|motorcycle|car_parts|supermarket|convenience|general|mall|department_store|hardware|mobile_phone|bakery|greengrocer|kiosk)$"', '"service"="vehicle_towing"',
    '"railway"~"^(station|halt)$"', '"highway"~"^(bus_station|bus_stop)$"', '"public_transport"="station"',
    '"aeroway"="aerodrome"', '"tourism"~"^(hotel|guest_house|motel|hostel)$"',
  ].map(f => `[out:json][timeout:90][bbox:${bbox}];nwr[${f}];out center tags;`);
}

async function fetchOne(q) {
  const errors = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    for (const url of ENDPOINTS) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'User-Agent': 'SOSRoad-directory-builder/1.0', 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'data=' + encodeURIComponent(q),
        });
        if (!res.ok) throw Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (!Array.isArray(json.elements) || json.remark) throw Error(json.remark ?? 'bad response');
        return json;
      } catch (e) {
        errors.push(`${new URL(url).host}: ${e.message}`);
      }
    }
    await new Promise(r => setTimeout(r, 5000 * (attempt + 1)));
  }
  throw Error(`Overpass failed for ${q}\n${errors.join('\n')}`);
}

async function fetchOverpass() {
  const out = { osm3s: null, elements: [] };
  for (const q of queries()) {
    const json = await fetchOne(q);
    out.osm3s ??= json.osm3s;
    out.elements.push(...json.elements);
    console.error(`${json.elements.length} from ${q.split(';')[1]}`);
  }
  return out;
}

function haversine(aLat, aLng, bLat, bLng) {
  const r = d => d * Math.PI / 180;
  const h = Math.sin(r(bLat - aLat) / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLng - aLng) / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const pick = (t, keys) => keys.map(k => t[k]?.trim()).find(Boolean) ?? '';
function address(t) {
  if (t['addr:full']) return t['addr:full'].trim();
  const street = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
  return [street, t['addr:suburb'] ?? t['addr:place']].filter(Boolean).join(', ');
}

// OSM and Overture both file many small clinics as hospitals and the odd hospital as a clinic;
// a name that says hospital, or clearly says clinic, settles it.
const CLINIC_NAME = /\b(clinic|clinics|dental|dentist|dent|diagnostics?|pathology|lab|laboratory|dispensary|poly ?clinic|physio\w*|scan|imaging|sonography|acupuncture|chiropractic|homeopath\w*|test tube|ivf)\b|^dr\.? ?[a-z]/i;
const HOSPITAL_NAME = /hospital|medical college|\bghati\b|nursing home|medicare/i;
function settleKind(kind, name) {
  if (kind === 'clinic' && /hospital/i.test(name)) return 'hospital';
  return kind === 'hospital' && CLINIC_NAME.test(name) && !HOSPITAL_NAME.test(name) ? 'clinic' : kind;
}

const inBox = (lat, lng) => lat >= BBOX[0] && lat <= BBOX[2] && lng >= BBOX[1] && lng <= BBOX[3];

function compact(row) {
  if (row.o === row.n) row.o = '';
  for (const k of ['a', 'p', 'h', 'o', 'w', 'e']) if (!row[k]) delete row[k];
  return row;
}

function toRow(el) {
  const t = el.tags ?? {};
  const rule = RULES.find(r => r.test(t));
  if (!rule) return null;
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  if (typeof lat !== 'number' || !inBox(lat, lng)) return null;
  let name = pick(t, ['name:en', 'name', 'brand', 'operator']);
  if (!name) {
    if (rule.named === undefined || !LABELS[rule.kind]) return null;
    name = LABELS[rule.kind];
  }
  return compact({
    i: `${el.type}/${el.id}`, n: name, t: settleKind(rule.kind, name), la: +lat.toFixed(6), lo: +lng.toFixed(6),
    a: address(t), p: pick(t, ['phone', 'contact:phone', 'contact:mobile', 'mobile', 'emergency:phone']),
    h: pick(t, ['opening_hours']), o: pick(t, ['description', 'operator']),
    w: pick(t, ['website', 'contact:website']).slice(0, 200),
  });
}

const GENERIC = new Set(['the', 'and', 'of', 'dr', 'shri', 'shree', 'sri', 'hospital', 'clinic', 'centre', 'center',
  'multispeciality', 'multi', 'speciality', 'super', 'medical', 'store', 'stores', 'hotel', 'restaurant', 'pvt', 'ltd',
  'aurangabad', 'sambhajinagar', 'chhatrapati', 'petrol', 'pump', 'station', 'atm', 'bank']);
const tokens = name => new Set(name.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 1 && !GENERIC.has(w)));
const group = kind => (kind === 'clinic' ? 'hospital' : kind);
function sameName(a, b) {
  const x = tokens(a), y = tokens(b);
  if (!x.size || !y.size) return a.toLowerCase() === b.toLowerCase();
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / Math.min(x.size, y.size) >= 0.6;
}

// Spatial index on ~110 m cells so matching thousands of rows stays fast.
const cellOf = (la, lo) => `${Math.floor(la * 900)}:${Math.floor(lo * 900)}`;
function index(rows) {
  const map = new Map();
  for (const r of rows) {
    const k = cellOf(r.la, r.lo);
    map.set(k, [...(map.get(k) ?? []), r]);
  }
  return map;
}
function near(map, row, meters) {
  const [a, b] = cellOf(row.la, row.lo).split(':').map(Number);
  const out = [];
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    for (const o of map.get(`${a + i}:${b + j}`) ?? []) if (haversine(o.la, o.lo, row.la, row.lo) <= meters) out.push(o);
  }
  return out;
}

const args = process.argv.slice(2);
const flag = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const raw = flag('--raw') ? JSON.parse(readFileSync(flag('--raw'), 'utf8')) : await fetchOverpass();
if (flag('--save')) writeFileSync(flag('--save'), JSON.stringify(raw));
const overture = flag('--overture') ? JSON.parse(readFileSync(flag('--overture'), 'utf8')) : null;

const previous = JSON.parse(readFileSync(OUT, 'utf8'));
const rows = new Map();
// Rows already shipped go first, so dedupe keeps their ids stable.
const shipped = new Set(previous.p.map(r => r.i));
const elements = [...raw.elements].sort((a, b) => shipped.has(`${b.type}/${b.id}`) - shipped.has(`${a.type}/${a.id}`));
for (const el of elements) {
  const row = toRow(el);
  if (row) rows.set(row.i, row);
}
// A way and a node often map the same place; keep the first.
const seen = index([]);
for (const row of [...rows.values()]) {
  const dup = row.n !== LABELS[row.t] && near(seen, row, 40).some(o => o.t === row.t && o.n === row.n);
  if (dup) { rows.delete(row.i); continue; }
  const k = cellOf(row.la, row.lo);
  seen.set(k, [...(seen.get(k) ?? []), row]);
}
const osmCount = rows.size;

const merge = { matched: 0, enriched: 0, added: 0, outsideBox: 0 };
if (overture) {
  const osmIndex = index([...rows.values()]);
  const added = index([]);
  for (const place of overture.places) {
    if (!inBox(place.lat, place.lng)) { merge.outsideBox++; continue; }
    const row = compact({
      i: `ovt/${place.id}`, n: place.name, t: settleKind(place.kind, place.name),
      la: place.lat, lo: place.lng, a: place.address, p: place.phone, w: place.website,
    });
    const radius = ['hospital', 'clinic', 'bus', 'railway', 'transit', 'parking'].includes(row.t) ? 120 : 60;
    const twin = near(osmIndex, row, radius).find(o => group(o.t) === group(row.t) && sameName(o.n, row.n));
    if (twin) {
      merge.matched++;
      let filled = false;
      for (const k of ['p', 'w', 'a']) if (!twin[k] && row[k]) { twin[k] = row[k]; filled = true; }
      if (filled) { twin.e = 'overture'; merge.enriched++; }
      continue;
    }
    if (near(added, row, radius).some(o => o.t === row.t && sameName(o.n, row.n))) continue;
    rows.set(row.i, row);
    const k = cellOf(row.la, row.lo);
    added.set(k, [...(added.get(k) ?? []), row]);
    merge.added++;
  }
}

const kept = previous.p.filter(r => rows.has(r.i)).length;
const dropped = previous.p.filter(r => !rows.has(r.i)).map(r => `${r.i} ${r.n}`);
const p = [...rows.values()].sort((a, b) => a.t.localeCompare(b.t) || a.n.localeCompare(b.n) || a.i.localeCompare(b.i));
const counts = {};
for (const r of p) counts[r.t] = (counts[r.t] ?? 0) + 1;
const sources = [{
  name: 'OpenStreetMap', license: 'ODbL-1.0', ids: 'node/, way/, relation/',
  attribution: '© OpenStreetMap contributors, https://www.openstreetmap.org/copyright',
  via: 'Overpass API, tools/city-directory.mjs', snapshot: raw.osm3s?.timestamp_osm_base ?? null, rows: osmCount,
}];
if (overture) sources.push({
  name: 'Overture Maps Foundation places', license: 'CDLA-Permissive-2.0', ids: 'ovt/<GERS id>',
  attribution: 'Overture Maps Foundation, https://overturemaps.org; includes Meta, Microsoft, Foursquare (Apache-2.0) and AllThePlaces (CC0) records',
  via: 'tools/overture-places.py', snapshot: overture.meta.release, minConfidence: overture.meta.minConfidence,
  rows: merge.added, enrichedOsmRows: merge.enriched,
});
const out = {
  v: 3, c: 'Chhatrapati Sambhajinagar', source: sources.map(s => s.name).join(' + '),
  license: sources.map(s => s.license).join(' + '), sources, verifiedAt: new Date().toISOString().slice(0, 10),
  center: CENTER, bbox: BBOX, n: p.length, counts, p,
};
writeFileSync(OUT, JSON.stringify(out));
console.log(JSON.stringify({ total: p.length, osm: osmCount, merge, counts, phones: p.filter(r => r.p).length,
  addresses: p.filter(r => r.a).length, hours: p.filter(r => r.h).length, bytes: JSON.stringify(out).length,
  previousKept: `${kept}/${previous.p.length}`, droppedFromPrevious: dropped }, null, 1));
