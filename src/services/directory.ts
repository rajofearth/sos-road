import type { Service, ServiceKind } from '../types';
import { distanceMeters } from '../lib/geo';
import csn from '../assets/csn-directory.json';

export const CITY_CENTER = { lat: 19.8762, lng: 75.3433 };
export const CITY_RADIUS_M = 22000;

type Center = { lat: number; lng: number };

// Rows built by tools/city-directory.mjs. Empty fields are omitted to keep the bundle small.
interface DirectoryRow {
  i: string;
  n: string;
  t: string;
  la: number;
  lo: number;
  a?: string;
  p?: string;
  h?: string;
  o?: string;
  w?: string;
  e?: string;
}

export interface DirectorySource {
  name: string;
  license: string;
  attribution: string;
  snapshot: string | null;
  rows: number;
}

const directory = csn as unknown as { sources: DirectorySource[]; verifiedAt: string; p: DirectoryRow[] };

// Credit lines the app must show wherever directory data appears (ODbL and CDLA attribution).
export const DIRECTORY_SOURCES: DirectorySource[] = directory.sources;
export const DIRECTORY_VERIFIED_AT = directory.verifiedAt;

const seed: Service[] = directory.p.map((row) => ({
  id: row.i,
  kind: row.t as ServiceKind,
  name: row.n,
  lat: row.la,
  lng: row.lo,
  phone: row.p || null,
  address: row.a || null,
  hours: row.h || null,
  website: row.w || null,
  description: row.o || null,
  source: 'cache',
  enrichedBy: row.e || null,
}));

export function mergeServices(center: Center, ...groups: Service[][]): Service[] {
  const byId = new Map<string, Service>();
  for (const group of groups) {
    for (const service of group) byId.set(service.id, service);
  }
  return [...byId.values()]
    .map((service) => ({
      ...service,
      distanceMeters: distanceMeters(center.lat, center.lng, service.lat, service.lng),
    }))
    .sort((a, b) => a.distanceMeters - b.distanceMeters);
}

export function cityServices(center = CITY_CENTER): Service[] {
  if (distanceMeters(center.lat, center.lng, CITY_CENTER.lat, CITY_CENTER.lng) > CITY_RADIUS_M) {
    return [];
  }
  return mergeServices(center, seed);
}
