import AsyncStorage from '@react-native-async-storage/async-storage';

const PREFIX = 'sosroad:';

export async function loadJSON<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(PREFIX + key);
    if (raw == null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function saveJSON(key: string, value: unknown): Promise<void> {
  try {
    await AsyncStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // best effort
  }
}

export async function removeKey(key: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(PREFIX + key);
  } catch {
    // best effort
  }
}

export const StorageKeys = {
  contacts: 'contacts',
  hazards: 'hazards',
  services: 'services',
  settings: 'settings',
  lang: 'lang',
  nearbySeen: 'nearbySeen',
} as const;
