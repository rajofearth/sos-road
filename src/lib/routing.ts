export interface LatLng {
  lat: number;
  lng: number;
}

export interface RouteResult {
  seconds: number | null;
  distanceM: number | null;
  points: LatLng[];
}

const OSRM_BASE = 'https://router.project-osrm.org/route/v1/driving';
const TIMEOUT_MS = 12000;

export function geoUri(lat: number, lng: number): string {
  return `geo:${lat},${lng}?q=${lat},${lng}`;
}

export function googleMapsDirectionsUrl(from: LatLng, to: LatLng): string {
  const origin = `${from.lat},${from.lng}`;
  const destination = `${to.lat},${to.lng}`;
  return `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${destination}&travelmode=driving`;
}

interface OsrmResponse {
  code?: string;
  routes?: {
    distance?: number;
    duration?: number;
    geometry?: { coordinates?: [number, number][] };
  }[];
}

export async function fetchRoute(from: LatLng, to: LatLng): Promise<RouteResult | null> {
  const url =
    `${OSRM_BASE}/${from.lng},${from.lat};${to.lng},${to.lat}` +
    `?overview=full&geometries=geojson`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const data = (await res.json()) as OsrmResponse;
    const route = data.routes && data.routes[0];
    if (data.code !== 'Ok' || !route) return null;
    const coords = route.geometry?.coordinates ?? [];
    const points: LatLng[] = coords.map((c) => ({ lat: c[1], lng: c[0] }));
    return {
      seconds: typeof route.duration === 'number' ? route.duration : null,
      distanceM: typeof route.distance === 'number' ? route.distance : null,
      points,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
