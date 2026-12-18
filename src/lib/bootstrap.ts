import * as Location from 'expo-location';
import { setLang } from '../i18n';
import { loadJSON, saveJSON, StorageKeys } from './storage';
import { useAppStore, type Settings } from '../store/useAppStore';
import { registerBackgroundTask } from '../services/background';
import { initializeDeviceId } from '../services/deviceHealth';
import { startMesh } from '../services/mesh';
import { fetchNearbyServices, getLastServiceError, getServiceDiagnostics } from '../services/overpass';
import { CITY_CENTER, CITY_RADIUS_M, cityServices, mergeServices } from '../services/directory';
import { distanceMeters } from './geo';
import type { DeviceFix, EmergencyContact, Hazard, Service } from '../types';

const SERVICES_STALE_MS = 10 * 60 * 1000;
const SERVICES_MOVE_M = 1500;
const SERVICES_RADIUS_M = 6000;
const RETRY_MS = 60000;
const LIVE_CACHE_KEY = 'services-v2';
const MAX_CACHED_SERVICES = 1200;

let booted = false;
let locationSub: Location.LocationSubscription | null = null;
let locationTask: Promise<void> | null = null;
let lastFetchAt = 0;
let lastAttemptAt = 0;
let lastFetchCenter: { lat: number; lng: number } | null = null;
let inFlight: Promise<void> | null = null;
let liveServices: Service[] = [];

function showServices(): void {
  const s = useAppStore.getState();
  const center = s.fix ?? CITY_CENTER;
  const nearby = liveServices.filter((service) =>
    distanceMeters(center.lat, center.lng, service.lat, service.lng) <= CITY_RADIUS_M
  );
  const sorted = mergeServices(center, cityServices(center), nearby);
  s.setServices(s.fix ? sorted : sorted.map((service) => ({ ...service, distanceMeters: undefined })));
}

function needsServicesRefresh(center: { lat: number; lng: number }): boolean {
  const moved = !lastFetchCenter || distanceMeters(
    lastFetchCenter.lat, lastFetchCenter.lng, center.lat, center.lng
  ) > SERVICES_MOVE_M;
  return moved || (
    Date.now() - lastAttemptAt > RETRY_MS &&
    Date.now() - lastFetchAt > SERVICES_STALE_MS
  );
}

export function applyFix(loc: Location.LocationObject): void {
  const fix: DeviceFix = {
    lat: loc.coords.latitude,
    lng: loc.coords.longitude,
    accuracyM: loc.coords.accuracy ?? undefined,
    speedMps: loc.coords.speed ?? null,
    altitudeM: loc.coords.altitude ?? null,
    headingDeg: loc.coords.heading ?? null,
    timestamp: loc.timestamp,
  };
  const s = useAppStore.getState();
  if (s.fix && s.fix.timestamp > fix.timestamp) return;
  s.setFix(fix);
  showServices();
  if (needsServicesRefresh(fix)) void refreshServices();
}

async function openLocation(): Promise<void> {
  const s = useAppStore.getState();
  s.setStatus({ location: 'requesting' });
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (!perm.granted) {
      s.setStatus({ location: 'denied' });
      return;
    }

    const last = await Location.getLastKnownPositionAsync({
      maxAge: 120000,
      requiredAccuracy: 1000,
    }).catch(() => null);
    if (last) applyFix(last);
    locationSub = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.Balanced,
        timeInterval: 15000,
        distanceInterval: 0,
      },
      applyFix,
      () => s.setStatus({ location: 'off' })
    );
    s.setStatus({ location: 'ok' });
  } catch (error) {
    s.setStatus({ location: 'off', lastError: String(error) });
  }
}

export function startLocation(): Promise<void> {
  if (locationTask) return locationTask;
  if (locationSub && useAppStore.getState().status.location === 'ok') return Promise.resolve();
  locationSub?.remove();
  locationSub = null;
  locationTask = openLocation().finally(() => {
    locationTask = null;
  });
  return locationTask;
}

async function performRefreshServices(): Promise<void> {
  const s = useAppStore.getState();
  const center = s.fix ?? CITY_CENTER;
  lastAttemptAt = Date.now();
  lastFetchCenter = center;
  s.setStatus({ servicesLoading: true, servicesDiag: null });
  try {
    const services = await fetchNearbyServices(center, SERVICES_RADIUS_M);
    if (!getLastServiceError()) {
      lastFetchAt = Date.now();
      if (services.length > 0) {
        liveServices = mergeServices(center, liveServices, services).slice(0, MAX_CACHED_SERVICES);
        void saveJSON(LIVE_CACHE_KEY, liveServices);
        showServices();
      }
    } else {
      lastFetchAt = 0;
    }
    s.setStatus({ servicesDiag: getServiceDiagnostics() });
  } finally {
    s.setStatus({ servicesLoading: false });
  }
}

export async function refreshServices(force = false): Promise<void> {
  if (inFlight) return inFlight;
  if (!force && !needsServicesRefresh(useAppStore.getState().fix ?? CITY_CENTER)) return;
  const task = performRefreshServices().catch(() => {
    useAppStore.getState().setStatus({ servicesDiag: 'Live directory unavailable' });
  }).finally(() => {
    inFlight = null;
    const center = useAppStore.getState().fix;
    if (center && needsServicesRefresh(center)) void refreshServices();
  });
  inFlight = task;
  return task;
}

export function persistSettings(settings: Settings): void {
  void saveJSON(StorageKeys.settings, settings);
}

export async function persistContacts(contacts: EmergencyContact[]): Promise<void> {
  await saveJSON(StorageKeys.contacts, contacts);
}

export async function bootstrap(): Promise<void> {
  if (booted) return;
  booted = true;
  const s = useAppStore.getState();
  showServices();

  const [settings, contacts, hazards, services] = await Promise.all([
    loadJSON<Settings>(StorageKeys.settings, s.settings),
    loadJSON<EmergencyContact[]>(StorageKeys.contacts, []),
    loadJSON<Hazard[]>(StorageKeys.hazards, []),
    loadJSON<Service[]>(LIVE_CACHE_KEY, []),
  ]);

  setLang(settings.lang ?? 'en');
  s.setSettings(settings);
  s.setContacts(contacts);
  s.setHazards(hazards);
  liveServices = services;
  showServices();

  registerBackgroundTask();
  void refreshServices();
  await initializeDeviceId();
  await startLocation();
  void startMesh().catch(() => undefined);
}
