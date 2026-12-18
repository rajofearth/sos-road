const EARTH_RADIUS_M = 6371000;

export function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function distanceMeters(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number
): number {
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const lat1 = toRad(aLat);
  const lat2 = toRad(bLat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function bearingDeg(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number
): number {
  const dLng = toRad(bLng - aLng);
  const lat1 = toRad(aLat);
  const lat2 = toRad(bLat);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (Math.atan2(y, x) * 180) / Math.PI;
}

export function formatDistance(meters: number | undefined | null): string {
  if (meters == null || !isFinite(meters)) return '';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(meters < 10000 ? 1 : 0)} km`;
}

export function formatEta(seconds: number | undefined | null): string {
  if (seconds == null || !isFinite(seconds) || seconds <= 0) return '';
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  return `${h} h ${mins % 60} min`;
}

export function haversineMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  return distanceMeters(a.lat, a.lng, b.lat, b.lng);
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function isPlausibleFix(
  prev: { lat: number; lng: number; timestamp: number } | null | undefined,
  next: { lat: number; lng: number; timestamp: number },
  maxSpeedMps = 90
): boolean {
  if (!prev) return true;
  const dtSeconds = Math.abs(next.timestamp - prev.timestamp) / 1000;
  if (dtSeconds <= 0) return true;
  const d = haversineMeters(prev, next);
  const speed = d / dtSeconds;
  return speed <= maxSpeedMps;
}

export function metersToDegLat(meters: number): number {
  return meters / 111320;
}

export function metersToDegLng(meters: number, atLat: number): number {
  const scale = Math.cos(toRad(atLat));
  return meters / (111320 * Math.max(0.05, Math.abs(scale)));
}
