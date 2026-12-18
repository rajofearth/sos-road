import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import type { DeviceFix } from '../types';
import { useAppStore } from '../store/useAppStore';
import { Nearby } from './nearby';

export const LOCATION_TASK = 'sosroad-location-task';

const FOREGROUND_TITLE = 'SOS Road active';
const FOREGROUND_TEXT = 'Passing alerts between nearby phones';

let defined = false;

function locationToFix(location: Location.LocationObject): DeviceFix | null {
  const coords = location?.coords;
  if (!coords || typeof coords.latitude !== 'number' || typeof coords.longitude !== 'number') {
    return null;
  }
  return {
    lat: coords.latitude,
    lng: coords.longitude,
    accuracyM: coords.accuracy ?? undefined,
    speedMps: coords.speed ?? null,
    altitudeM: coords.altitude ?? null,
    headingDeg: coords.heading ?? null,
    timestamp: typeof location.timestamp === 'number' ? location.timestamp : Date.now(),
  };
}

export function registerBackgroundTask(): void {
  if (defined) return;
  defined = true;
  try {
    if (TaskManager.isTaskDefined(LOCATION_TASK)) return;
    TaskManager.defineTask<{ locations: Location.LocationObject[] }>(
      LOCATION_TASK,
      async ({ data, error }) => {
        try {
          if (error) return;
          const locations = data?.locations;
          if (!locations || locations.length === 0) return;
          const latest = locations[locations.length - 1];
          const fix = locationToFix(latest);
          if (!fix) return;
          useAppStore.getState().setFix(fix);
          // Location sharing is opt-in and handled by the mesh beacon.
        } catch {
          // never throw from a background task
        }
      }
    );
  } catch {
    // task manager unavailable (for example on web)
  }
}

registerBackgroundTask();

export async function startBackground(): Promise<boolean> {
  try {
    registerBackgroundTask();

    const foreground = await Location.requestForegroundPermissionsAsync();
    if (!foreground.granted) {
      useAppStore.getState().setStatus({ location: 'denied', lastError: 'location-permission-denied' });
      return false;
    }

    const background = await Location.requestBackgroundPermissionsAsync();
    if (!background.granted) {
      useAppStore.getState().setStatus({ location: 'denied', lastError: 'background-permission-denied' });
      return false;
    }

    const alreadyRunning = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK);
    if (!alreadyRunning) {
      await Location.startLocationUpdatesAsync(LOCATION_TASK, {
        accuracy: Location.Accuracy.High,
        distanceInterval: 10,
        timeInterval: 5000,
        pausesUpdatesAutomatically: false,
        showsBackgroundLocationIndicator: true,
        foregroundService: {
          notificationTitle: FOREGROUND_TITLE,
          notificationBody: FOREGROUND_TEXT,
          notificationColor: '#E5484D',
          killServiceOnDestroy: false,
        },
      });
    }

    await Nearby.setForegroundService(true, FOREGROUND_TITLE, FOREGROUND_TEXT);

    useAppStore.getState().setStatus({ background: true, location: 'ok', lastError: null });
    return true;
  } catch (error) {
    useAppStore
      .getState()
      .setStatus({ lastError: error instanceof Error ? error.message : 'background-start-failed' });
    return false;
  }
}

export async function stopBackground(): Promise<void> {
  try {
    const running = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK);
    if (running) {
      await Location.stopLocationUpdatesAsync(LOCATION_TASK);
    }
  } catch {
    // ignore
  }

  try {
    await Nearby.setForegroundService(false, FOREGROUND_TITLE, FOREGROUND_TEXT);
  } catch {
    // ignore
  }

  useAppStore.getState().setStatus({ background: false });
}
