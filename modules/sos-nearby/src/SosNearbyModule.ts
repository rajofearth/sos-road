import { NativeModule, requireOptionalNativeModule } from 'expo';

export interface DeviceFix {
  lat: number;
  lng: number;
  accuracyM?: number;
  speedMps?: number | null;
  altitudeM?: number | null;
  headingDeg?: number | null;
  timestamp: number;
}

export interface PeerDevice {
  endpointId: string;
  name: string;
  deviceId: string;
  firstSeen: number;
  lastSeen: number;
  lastFix?: DeviceFix | null;
}

export interface NearbyStartOptions {
  deviceId: string;
  name: string;
}

export type NearbyEvent =
  | { type: 'peerFound'; peer: PeerDevice }
  | { type: 'peerLost'; endpointId: string }
  | { type: 'peerFix'; endpointId: string; fix: DeviceFix }
  | { type: 'connected'; endpointId: string; name: string; deviceId: string }
  | { type: 'disconnected'; endpointId: string }
  | {
      type: 'message';
      endpointId: string;
      envelope: Record<string, unknown>;
      bytes: number;
    }
  | { type: 'bytes'; sent: number; received: number }
  | { type: 'error'; message: string };

export interface SmsStatusEvent {
  batchId: string;
  token: string;
  state: 'sent' | 'delivered' | 'failed';
  reason?: string;
}

export type NearbyEventsMap = {
  onNearbyEvent: (event: NearbyEvent) => void;
  onSmsStatus: (event: SmsStatusEvent) => void;
};

declare class SosNearbyModule extends NativeModule<NearbyEventsMap> {
  isAvailable(): boolean;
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
  /** 'ready' | 'noTelephony' | 'denied' | 'noSim'. Never prompts. Use src/services/directSms.ts. */
  directSmsCapability(): string;
  sendDirectSms(batchId: string, token: string, number: string, message: string): Promise<string>;
}

export const nativeModule =
  requireOptionalNativeModule<SosNearbyModule>('SosNearby');

export const isAvailable = (): boolean => nativeModule?.isAvailable() ?? false;

const SosNearby = {
  available: nativeModule != null,

  isAvailable,

  start(options: NearbyStartOptions): Promise<void> {
    return nativeModule?.start(options) ?? Promise.resolve();
  },

  stop(): Promise<void> {
    return nativeModule?.stop() ?? Promise.resolve();
  },

  send(endpointId: string, json: string): Promise<boolean> {
    return nativeModule?.send(endpointId, json) ?? Promise.resolve(false);
  },

  broadcast(json: string): Promise<number> {
    return nativeModule?.broadcast(json) ?? Promise.resolve(0);
  },

  getPeers(): Promise<PeerDevice[]> {
    return nativeModule?.getPeers() ?? Promise.resolve([]);
  },

  setForegroundService(
    enabled: boolean,
    title: string,
    text: string
  ): Promise<void> {
    return (
      nativeModule?.setForegroundService(enabled, title, text) ??
      Promise.resolve()
    );
  },

  publishFix(fix: DeviceFix): Promise<void> {
    return nativeModule?.publishFix(fix) ?? Promise.resolve();
  },

  addListener(
    listener: (event: NearbyEvent) => void
  ): { remove: () => void } | null {
    return nativeModule?.addListener('onNearbyEvent', listener) ?? null;
  },
};

export default SosNearby;
