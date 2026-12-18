import { requireOptionalNativeModule } from 'expo-modules-core';
import type { DeviceFix, NearbyEvent, PeerDevice } from '../types';

export interface NearbyStartOptions {
  deviceId: string;
  name: string;
}

export interface SosNearbyNative {
  addListener(
    eventName: 'onNearbyEvent',
    listener: (event: NearbyEvent) => void
  ): { remove: () => void };
  start(options: NearbyStartOptions): Promise<void>;
  stop(): Promise<void>;
  send(endpointId: string, json: string): Promise<boolean>;
  broadcast(json: string): Promise<number>;
  getPeers(): Promise<PeerDevice[]>;
  setForegroundService(
    enabled: boolean,
    title: string,
    text: string
  ): Promise<void>;
  publishFix(fix: DeviceFix): Promise<void>;
  isAvailable(): boolean;
}

const native = requireOptionalNativeModule<SosNearbyNative>('SosNearby');

export const hasNativeNearby = (() => {
  try {
    return native?.isAvailable() === true;
  } catch {
    return false;
  }
})();

export const Nearby = {
  available: hasNativeNearby,

  async start(options: NearbyStartOptions): Promise<void> {
    if (native) return native.start(options);
  },

  async stop(): Promise<void> {
    if (native) return native.stop();
  },

  async send(endpointId: string, json: string): Promise<boolean> {
    if (native) return native.send(endpointId, json);
    return false;
  },

  async broadcast(json: string): Promise<number> {
    if (native) return native.broadcast(json);
    return 0;
  },

  async getPeers(): Promise<PeerDevice[]> {
    if (native) return native.getPeers();
    return [];
  },

  async setForegroundService(
    enabled: boolean,
    title: string,
    text: string
  ): Promise<void> {
    if (native) return native.setForegroundService(enabled, title, text);
  },

  async publishFix(fix: DeviceFix): Promise<void> {
    if (native) return native.publishFix(fix);
  },

  subscribe(listener: (event: NearbyEvent) => void): () => void {
    if (native) {
      const sub = native.addListener('onNearbyEvent', listener);
      return () => sub.remove();
    }
    return () => undefined;
  },
};

let mockStarted = false;
let mockTimer: ReturnType<typeof setInterval> | null = null;
const mockListeners = new Set<(event: NearbyEvent) => void>();

export function nearbyListenerCount(): number {
  return mockListeners.size;
}

export function subscribeWithMock(
  listener: (event: NearbyEvent) => void
): () => void {
  if (native) {
    const sub = native.addListener('onNearbyEvent', listener);
    return () => sub.remove();
  }
  mockListeners.add(listener);
  return () => mockListeners.delete(listener);
}

function emitMock(event: NearbyEvent): void {
  mockListeners.forEach((l) => l(event));
}

export function startMockMesh(deviceId: string, name: string): void {
  if (native || mockStarted) return;
  mockStarted = true;
  const peer: PeerDevice = {
    endpointId: 'mock-endpoint-1',
    name: 'Demo Phone',
    deviceId: 'mock-device-1',
    firstSeen: Date.now(),
    lastSeen: Date.now(),
  };
  emitMock({
    type: 'connected',
    endpointId: peer.endpointId,
    name: peer.name,
    deviceId: peer.deviceId,
  });
  emitMock({ type: 'peerFound', peer });
  emitMock({ type: 'bytes', sent: 0, received: 0 });
  let tick = 0;
  mockTimer = setInterval(() => {
    tick += 1;
    emitMock({
      type: 'peerFix',
      endpointId: peer.endpointId,
      fix: {
        lat: 18.521 + Math.sin(tick / 6) * 0.002,
        lng: 73.856 + Math.cos(tick / 6) * 0.002,
        speedMps: 6,
        altitudeM: 560,
        headingDeg: (tick * 12) % 360,
        accuracyM: 8,
        timestamp: Date.now(),
      },
    });
    emitMock({ type: 'bytes', sent: tick * 240, received: tick * 180 });
  }, 3000);
  void deviceId;
  void name;
}

export function stopMockMesh(): void {
  if (mockTimer) clearInterval(mockTimer);
  mockTimer = null;
  mockStarted = false;
}
