import type { Service, ServiceKind } from '../types';
import { distanceMeters } from '../lib/geo';

// Live lookups stay on roadside and medical help; the other kinds come from the offline
// directory, so the result cap is not spent on cafes.
export const SERVICE_KINDS: ServiceKind[] = [
  'police',
  'hospital',
  'clinic',
  'pharmacy',
  'ambulance',
  'fire',
  'garage',
  'fuel',
  'puncture',
  'tow',
  'railway',
  'bus',
];

export const KIND_OSM_TAGS: Record<ServiceKind, string[]> = {
  police: ['amenity=police'],
  hospital: ['amenity=hospital'],
  clinic: ['amenity=clinic', 'amenity=doctors'],
  pharmacy: ['amenity=pharmacy'],
  ambulance: ['emergency=ambulance_station'],
  fire: ['amenity=fire_station'],
  garage: ['shop=car_repair'],
  fuel: ['amenity=fuel'],
  puncture: ['shop=tyres'],
  tow: ['service=vehicle_towing'],
  railway: ['railway=station'],
  bus: ['amenity=bus_station', 'highway=bus_station'],
  food: ['amenity=restaurant', 'amenity=fast_food', 'amenity=cafe'],
  lodging: ['tourism=hotel', 'tourism=guest_house'],
  atm: ['amenity=atm'],
  shop: ['shop=supermarket', 'shop=convenience'],
  parking: ['amenity=parking'],
  toilet: ['amenity=toilets'],
  water: ['amenity=drinking_water'],
  transit: ['highway=bus_stop'],
  other: [],
};

export const KIND_LABELS: Record<ServiceKind, string> = {
  police: 'Police',
  hospital: 'Hospital',
  clinic: 'Clinic',
  pharmacy: 'Pharmacy',
  food: 'Food',
  lodging: 'Lodging',
  atm: 'ATM',
  shop: 'Shop',
  parking: 'Parking',
  toilet: 'Toilet',
  water: 'Water',
  transit: 'Transit',
  ambulance: 'Ambulance',
  fire: 'Fire',
  garage: 'Garage',
  fuel: 'Fuel',
  puncture: 'Puncture',
  tow: 'Tow',
  railway: 'Railway',
  bus: 'Bus stand',
  other: 'Help',
};

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const TIMEOUT_MS = 6500;


const CACHE_MS = 60000;
const DEDUPE_METERS = 25;

let lastError: string | null = null;

export function getLastServiceError(): string | null {
  return lastError;
}


interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

interface OverpassResponse {
  remark?: string;
  elements?: OverpassElement[];
}

let cache: { key: string; at: number; data: Service[] } | null = null;

function cacheKey(center: { lat: number; lng: number }, radiusM: number): string {
  const r = Math.round(radiusM / 500);
  return `${center.lat.toFixed(3)}:${center.lng.toFixed(3)}:${r}`;
}

function readCache(key: string): Service[] | null {
  if (cache && cache.key === key && Date.now() - cache.at < CACHE_MS) {
    return cache.data;
  }
  return null;
}

function buildQuery(
  center: { lat: number; lng: number },
  radiusM: number,
  kinds: ServiceKind[] = SERVICE_KINDS
): string {
  const radius = Math.max(50, Math.round(radiusM));
  const around = `around:${radius},${center.lat},${center.lng}`;
  const clauses: string[] = [];
  for (const kind of kinds) {
    for (const tag of KIND_OSM_TAGS[kind]) {
      const eq = tag.indexOf('=');
      if (eq <= 0) continue;
      const key = tag.slice(0, eq);
      const value = tag.slice(eq + 1);
      clauses.push(`nwr(${around})["${key}"="${value}"];`);
    }
  }
  return `[out:json][timeout:10];(${clauses.join('')});out center 300;`;
}

// Small "X Hospital" places are often tagged clinic in this city, and the reverse; trust the name.
function settleKind(kind: ServiceKind, name: string): ServiceKind {
  if (kind === 'clinic' && /hospital/i.test(name)) return 'hospital';
  if (
    kind === 'hospital' &&
    /\b(clinic|dental|diagnostics?|pathology|lab|dispensary)\b/i.test(name) &&
    !/hospital|nursing home/i.test(name)
  ) {
    return 'clinic';
  }
  return kind;
}

function classify(tags: Record<string, string>): ServiceKind | null {
  for (const kind of SERVICE_KINDS) {
    for (const tag of KIND_OSM_TAGS[kind]) {
      const eq = tag.indexOf('=');
      if (eq <= 0) continue;
      const key = tag.slice(0, eq);
      const value = tag.slice(eq + 1);
      if (tags[key] === value) return kind;
    }
  }
  return null;
}

const PHONE_KEYS = [
  'phone',
  'contact:phone',
  'contact:mobile',
  'mobile',
  'telephone',
  'contact:telephone',
  'emergency:phone',
] as const;

function extractPhone(tags: Record<string, string>): string | null {
  for (const key of PHONE_KEYS) {
    const value = tags[key];
    if (value && value.trim().length > 0) return value.trim();
  }
  return null;
}

function buildAddress(tags: Record<string, string>): string | null {
  const street = [tags['addr:housenumber'], tags['addr:street']]
    .filter((p) => !!p)
    .join(' ')
    .trim();
  const parts = [
    street,
    tags['addr:suburb'],
    tags['addr:city'],
  ].filter((p): p is string => !!p && p.length > 0);
  const joined = parts.join(', ').trim();
  // A bare PIN code is not useful to a stranded driver; drop it.
  if (!joined || /^\d{6}$/.test(joined)) {
    return tags['addr:street'] ?? null;
  }
  return joined;
}

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[.,/#!$%^&*;:{}=_`~()"'\-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function elementLatLng(el: OverpassElement): { lat: number; lng: number } | null {
  if (typeof el.lat === 'number' && typeof el.lon === 'number') {
    return { lat: el.lat, lng: el.lon };
  }
  if (el.center && typeof el.center.lat === 'number' && typeof el.center.lon === 'number') {
    return { lat: el.center.lat, lng: el.center.lon };
  }
  return null;
}

function parse(data: OverpassResponse, center: { lat: number; lng: number }): Service[] {
  const elements = Array.isArray(data.elements) ? data.elements : [];
  const built: Service[] = [];
  for (const el of elements) {
    const tags = el.tags;
    if (!tags) continue;
    const kind = classify(tags);
    if (!kind) continue;
    const pos = elementLatLng(el);
    if (!pos) continue;
    const name = tags['name:en'] || tags.name || tags.brand || tags.operator || KIND_LABELS[kind];
    const phone = extractPhone(tags);
    built.push({
      id: `${el.type}/${el.id}`,
      name,
      kind: settleKind(kind, name),
      lat: pos.lat,
      lng: pos.lng,
      distanceMeters: distanceMeters(center.lat, center.lng, pos.lat, pos.lng),
      phone,
      address: buildAddress(tags),
      hours: tags.opening_hours ?? null,
      description: tags.description ?? tags.operator ?? null,
      source: 'overpass',
    });
  }
  return built;
}

function dedupe(list: Service[]): Service[] {
  const out: Service[] = [];
  for (const s of list) {
    const name = normalizeName(s.name);
    const dup = out.some(
      (k) =>
        distanceMeters(k.lat, k.lng, s.lat, s.lng) <= DEDUPE_METERS &&
        normalizeName(k.name) === name
    );
    if (!dup) out.push(s);
  }
  return out;
}

const USER_AGENT = 'SOSRoad/1.0 (Android roadside assistance)';

const GET_HEADERS = {
  Accept: '*/*',
  'User-Agent': USER_AGENT,
};

let lastDiag: string | null = null;

export function getServiceDiagnostics(): string | null {
  return lastDiag;
}

function hostOf(url: string): string {
  const match = url.match(/^https?:\/\/([^/]+)/);
  return match ? match[1] : url;
}

function errText(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

async function runWithTimeout<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

function toSorted(center: { lat: number; lng: number }, data: OverpassResponse): Service[] {
  return dedupe(parse(data, center)).sort(
    (a, b) => (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity)
  );
}


export async function fetchNearbyServices(
  center: { lat: number; lng: number },
  radiusM = 6000
): Promise<Service[]> {
  const key = cacheKey(center, radiusM);
  const cached = readCache(key);
  lastError = null;
  if (cached) return cached;

  const query = encodeURIComponent(buildQuery(center, radiusM));
  const reasons: string[] = [];
  for (const endpoint of ENDPOINTS) {
    try {
      const data = await runWithTimeout<OverpassResponse>(
        `${endpoint}?data=${query}`,
        { method: 'GET', headers: GET_HEADERS },
        TIMEOUT_MS
      );
      if (!Array.isArray(data.elements) || data.remark) {
        throw new Error(data.remark ?? 'Invalid Overpass response');
      }
      const services = toSorted(center, data);
      cache = { key, at: Date.now(), data: services };
      lastDiag = `${hostOf(endpoint)}: ${services.length} nearby services`;
      return services;
    } catch (error) {
      reasons.push(`${hostOf(endpoint)}: ${errText(error)}`);
    }
  }
  lastError = reasons.join(' | ');
  lastDiag = 'Live directory unavailable';
  return [];
}

