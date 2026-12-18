import type {
  DeviceFix,
  Hazard,
  RelayEnvelope,
  RelayKind,
  Service,
  SosAlert,
} from '../types';

export const RELAY_VERSION = 1;
export const DEFAULT_TTL = 3;
export const MAX_PAYLOAD_CHARS = 24000;

export function encodeEnvelope(envelope: RelayEnvelope): string {
  return JSON.stringify(envelope);
}

export function decodeEnvelope(json: string): RelayEnvelope | null {
  try {
    const parsed = JSON.parse(json) as RelayEnvelope;
    if (!parsed || parsed.v !== RELAY_VERSION) return null;
    if (typeof parsed.kind !== 'string') return null;
    if (typeof parsed.fromDeviceId !== 'string') return null;
    if (typeof parsed.fromName !== 'string' || !Number.isSafeInteger(parsed.sentAt)) return null;
    if (!Number.isInteger(parsed.hops) || parsed.hops < 0 || !Number.isInteger(parsed.ttl) ||
        parsed.ttl > DEFAULT_TTL || parsed.hops >= parsed.ttl) return null;
    if (!parsed.payload || typeof parsed.payload !== 'object') return null;
    const payload = parsed.payload as Partial<SosPayload>;
    const fix = payload.fix;
    if (fix != null && (!Number.isFinite(fix.lat) || !Number.isFinite(fix.lng) ||
        Math.abs(fix.lat) > 90 || Math.abs(fix.lng) > 180)) return null;
    if (parsed.kind === 'sos' && (typeof payload.reason !== 'string' ||
        !Array.isArray(payload.peersSeen) || payload.peersSeen.some(p => !p || typeof p.deviceId !== 'string'))) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function makeEnvelope(
  kind: RelayKind,
  fromDeviceId: string,
  fromName: string,
  payload: unknown,
  ttl = DEFAULT_TTL
): RelayEnvelope {
  return {
    v: RELAY_VERSION,
    kind,
    fromDeviceId,
    fromName,
    sentAt: Date.now(),
    hops: 0,
    ttl,
    payload,
  };
}

export function relayForward(envelope: RelayEnvelope): RelayEnvelope | null {
  if (envelope.hops + 1 >= envelope.ttl) return null;
  return { ...envelope, hops: envelope.hops + 1 };
}

export interface SosPayload {
  fix: DeviceFix | null;
  reason: string;
  peersSeen: { deviceId: string; name: string; lastSeen: number }[];
  batteryPct: number | null;
  charging: boolean | null;
  hasPhoto: boolean;
  hasAudio: boolean;
  note: string | null;
  evidenceId: string | null;
}

export type RelayPayloadMap = {
  beacon: { fix: DeviceFix | null; name: string };
  sos: SosPayload;
  hazard: Hazard;
  services: Service[];
  'service-request': { kinds: string[]; fix: DeviceFix | null };
  'service-response': { services: Service[] };
  'call-request': { reason: string; fix: DeviceFix | null; phone: string | null };
  'call-response': { requestId: string; accepted: boolean; byName: string };
};

export function relaySummary(envelope: RelayEnvelope): string {
  switch (envelope.kind) {
    case 'sos':
      return `SOS from ${envelope.fromName}`;
    case 'hazard':
      return `Hazard reported by ${envelope.fromName}`;
    case 'call-request':
      return `${envelope.fromName} needs you to make a call`;
    default:
      return `${envelope.kind} from ${envelope.fromName}`;
  }
}

export function buildSosAlert(
  envelope: RelayEnvelope,
  viaRelay: boolean
): SosAlert | null {
  if (envelope.kind !== 'sos') return null;
  const payload = envelope.payload as SosPayload;
  return {
    id: `${envelope.fromDeviceId}-${envelope.sentAt}`,
    fromDeviceId: envelope.fromDeviceId,
    fromName: envelope.fromName,
    createdAt: envelope.sentAt,
    reason: (payload.reason as SosAlert['reason']) ?? 'other',
    fix: payload.fix,
    peersSeen: (payload.peersSeen ?? []).map((p) => ({
      endpointId: p.deviceId,
      deviceId: p.deviceId,
      name: p.name,
      firstSeen: p.lastSeen,
      lastSeen: p.lastSeen,
    })),
    evidence: {
      batteryPct: payload.batteryPct,
      charging: payload.charging,
      photoUri: payload.hasPhoto ? 'peer-photo' : null,
      audioUri: payload.hasAudio ? 'peer-audio' : null,
      audioDurationMs: null,
      note: payload.note,
    },
    viaRelay,
    seen: false,
  };
}

export function chunkForTransfer(
  envelope: RelayEnvelope,
  maxChars = MAX_PAYLOAD_CHARS
): string[] {
  const json = encodeEnvelope(envelope);
  if (json.length <= maxChars) return [json];
  const chunks: string[] = [];
  for (let i = 0; i < json.length; i += maxChars) {
    chunks.push(json.slice(i, i + maxChars));
  }
  return chunks;
}
