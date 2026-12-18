export type Lang = 'en' | 'hi' | 'mr';

export type ServiceKind =
  | 'police'
  | 'hospital'
  | 'ambulance'
  | 'fire'
  | 'garage'
  | 'fuel'
  | 'puncture'
  | 'tow'
  | 'railway'
  | 'bus'
  | 'clinic'
  | 'pharmacy'
  | 'food'
  | 'lodging'
  | 'atm'
  | 'shop'
  | 'parking'
  | 'toilet'
  | 'water'
  | 'transit'
  | 'other';

export interface Service {
  id: string;
  name: string;
  kind: ServiceKind;
  lat: number;
  lng: number;
  distanceMeters?: number;
  phone?: string | null;
  address?: string | null;
  hours?: string | null;
  website?: string | null;
  description?: string | null;
  source: 'overpass' | 'relayed' | 'cache';
  enrichedBy?: string | null;
}

export interface RoutePlan {
  serviceId: string;
  points: { lat: number; lng: number }[];
  distanceM: number | null;
  durationS: number | null;
}

export interface EmergencyContact {
  id: string;
  name: string;
  phone: string;
  isSos: boolean;
}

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
  roundTripMs?: number | null;
  lastFix?: DeviceFix | null;
}

export type SosReason =
  | 'accident'
  | 'breakdown'
  | 'medical'
  | 'police'
  | 'fire'
  | 'flood'
  | 'unsafe'
  | 'other';

export interface SosEvidence {
  batteryPct: number | null;
  charging: boolean | null;
  photoUri: string | null;
  audioUri: string | null;
  audioDurationMs: number | null;
  note: string | null;
}

export interface SosAlert {
  id: string;
  fromDeviceId: string;
  fromName: string;
  createdAt: number;
  reason: SosReason;
  fix: DeviceFix | null;
  peersSeen: PeerDevice[];
  evidence: Partial<SosEvidence>;
  viaRelay: boolean;
  seen: boolean;
}

export interface Hazard {
  id: string;
  kind: SosReason;
  lat: number;
  lng: number;
  createdAt: number;
  note?: string | null;
  fromDeviceId: string;
}

export type RelayKind =
  | 'ping'
  | 'pong'
  | 'beacon'
  | 'sos'
  | 'hazard'
  | 'services'
  | 'service-request'
  | 'service-response'
  | 'call-request'
  | 'call-response';

export interface RelayEnvelope {
  v: 1;
  kind: RelayKind;
  fromDeviceId: string;
  fromName: string;
  sentAt: number;
  hops: number;
  ttl: number;
  payload: unknown;
}

export type NearbyEvent =
  | { type: 'peerFound'; peer: PeerDevice }
  | { type: 'peerLost'; endpointId: string }
  | { type: 'peerFix'; endpointId: string; fix: DeviceFix }
  | {
      type: 'connected';
      endpointId: string;
      name: string;
      deviceId: string;
    }
  | { type: 'disconnected'; endpointId: string }
  | { type: 'message'; endpointId: string; envelope: RelayEnvelope; bytes: number }
  | { type: 'bytes'; sent: number; received: number }
  | { type: 'error'; message: string };
