import type { Service, ServiceKind } from '../types';
import { distanceMeters } from '../lib/geo';
import csn from '../assets/csn-directory.json';

export const CITY_CENTER = { lat: 19.8762, lng: 75.3433 };
export const CITY_RADIUS_M = 22000;

type Center = { lat: number; lng: number };

const seed: Service[] = csn.p.map((row) => ({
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
