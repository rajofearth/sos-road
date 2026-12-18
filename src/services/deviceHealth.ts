import * as Battery from 'expo-battery';
import * as Device from 'expo-device';
import { loadJSON, saveJSON } from '../lib/storage';

const DEVICE_ID_KEY = 'deviceId';
const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

let cachedId: string | null = null;
let initialization: Promise<void> | undefined;

function randomId(): string {
  let out = 'dev-';
  for (let i = 0; i < 14; i += 1) {
    out += ID_ALPHABET[Math.floor(Math.random() * ID_ALPHABET.length)];
  }
  return out;
}

export function initializeDeviceId(): Promise<void> {
  return initialization ??= loadJSON<string | null>(DEVICE_ID_KEY, null).then(async stored => {
    if (typeof stored === 'string' && stored) cachedId = stored;
    else await saveJSON(DEVICE_ID_KEY, deviceId());
  });
}

export function deviceId(): string {
  return cachedId ??= randomId();
}

export async function getBattery(): Promise<{
  pct: number | null;
  charging: boolean | null;
}> {
  try {
    const [level, state] = await Promise.all([
      Battery.getBatteryLevelAsync(),
      Battery.getBatteryStateAsync(),
    ]);

    const pct =
      typeof level === 'number' && level >= 0
        ? Math.max(0, Math.min(100, Math.round(level * 100)))
        : null;

    let charging: boolean | null = null;
    if (state === Battery.BatteryState.CHARGING || state === Battery.BatteryState.FULL) {
      charging = true;
    } else if (
      state === Battery.BatteryState.UNPLUGGED ||
      state === Battery.BatteryState.NOT_CHARGING
    ) {
      charging = false;
    }

    return { pct, charging };
  } catch {
    return { pct: null, charging: null };
  }
}

export async function getDeviceSummary(): Promise<{
  model: string | null;
  os: string | null;
}> {
  try {
    const rawModel = Device.modelName ?? Device.modelId;
    const model = typeof rawModel === 'string' && rawModel.length > 0 ? rawModel : null;

    const parts = [Device.osName, Device.osVersion].filter(
      (part): part is string => typeof part === 'string' && part.length > 0
    );
    const os = parts.length > 0 ? parts.join(' ') : null;

    return { model, os };
  } catch {
    return { model: null, os: null };
  }
}
