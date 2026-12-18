import type { RelayEnvelope } from '../types';
import { buildSosAlert, decodeEnvelope, encodeEnvelope, makeEnvelope, relayForward, type SosPayload } from './relay';

type Phone = 'A' | 'B' | 'C';
type Link = readonly [Phone, Phone];
type Reception = { phone: Phone; hops: number; hasLocation: boolean };
type Frame = {
  at: number;
  detail: string;
  links: readonly Link[];
  received: Reception[];
};

export const rehearsals = {
  direct: { title: 'Direct', detail: 'Two phones in range. B receives the practice SOS directly.', phones: ['A', 'B'] },
  relay: { title: 'Through a relay', detail: 'A and C are out of range. B can reach both.', phones: ['A', 'B', 'C'] },
  disconnected: { title: 'Connection drops', detail: 'B receives the SOS, then loses contact with C during forwarding.', phones: ['A', 'B', 'C'] },
  duplicate: { title: 'Repeat packet', detail: 'B gets the same SOS twice and shows one alert.', phones: ['A', 'B'] },
  limit: { title: 'Hop limit', detail: 'B receives the SOS with no remaining forwards.', phones: ['A', 'B', 'C'] },
  noFix: { title: 'No GPS fix', detail: 'A has no location to share. B can still receive the SOS.', phones: ['A', 'B'] },
} as const;

export type Rehearsal = keyof typeof rehearsals;

// These are scripted pauses, independent of Nearby discovery and radio performance.
const DISCOVERY_MS = 1200;
const TRANSFER_MS = 900;
const LINK_DROP_MS = 450;
const FIXTURE_TIME = 1700000000000;

export function rehearse(scenario: Rehearsal): Frame[] {
  const frames: Frame[] = [];
  const received: Reception[] = [];
  const seen = new Map<Phone, Set<string>>();
  const phones: readonly Phone[] = rehearsals[scenario].phones;
  for (const phone of phones) seen.set(phone, new Set());

  let links: readonly Link[] = [];
  let at = 0;
  const record = (detail: string) => frames.push({ at, detail, links, received: [...received] });
  record('Looking for simulated phones.');
  at += DISCOVERY_MS;
  links = phones.length === 3 ? [['A', 'B'], ['B', 'C']] : [['A', 'B']];
  record(phones.length === 3 ? 'A ↔ B and B ↔ C connected.' : 'A ↔ B connected.');

  const payload: SosPayload = {
    fix: scenario === 'noFix' ? null : { lat: 12.97, lng: 77.59, timestamp: FIXTURE_TIME },
    reason: 'other',
    peersSeen: [],
    batteryPct: null,
    charging: null,
    hasPhoto: false,
    hasAudio: false,
    note: 'Practice SOS',
    evidenceId: null,
  };
  const packet = { ...makeEnvelope('sos', 'A', 'Phone A', payload, scenario === 'limit' ? 1 : undefined), sentAt: FIXTURE_TIME };

  function receive(phone: Phone, wire: string) {
    const env = decodeEnvelope(wire);
    if (!env || env.fromDeviceId === phone) return null;
    const key = `${env.fromDeviceId}-${env.kind}-${env.sentAt}`;
    const inbox = seen.get(phone)!;
    if (inbox.has(key)) return null;
    inbox.add(key);
    const alert = buildSosAlert(env, env.hops > 0);
    if (!alert) return null;
    received.push({ phone, hops: env.hops, hasLocation: alert.fix !== null });
    record(`Phone ${phone} received the practice SOS.`);
    return env;
  }

  function transfer(from: Phone, to: Phone, env: RelayEnvelope, duration = TRANSFER_MS) {
    at += duration;
    if (!links.some(([a, b]) => (from === a && to === b) || (from === b && to === a))) {
      record(`Phone ${to} missed the SOS because the link dropped.`);
      return null;
    }
    return receive(to, encodeEnvelope(env));
  }

  at += 600;
  record('Phone A sends a practice SOS.');
  const atB = transfer('A', 'B', packet);
  if (atB && scenario === 'duplicate') {
    at += 600;
    record('The simulated link repeats the original packet.');
    at += TRANSFER_MS;
    if (!receive('B', encodeEnvelope(packet))) record('Phone B ignored the repeat packet.');
  }
  if (atB && phones.length === 3) {
    at += 600;
    const forwarded = relayForward(atB);
    if (!forwarded) {
      record('Phone B reached the hop limit. Phone C did not receive the SOS.');
    } else {
      record('Phone B forwards the SOS.');
      if (scenario === 'disconnected') {
        at += LINK_DROP_MS;
        links = [['A', 'B']];
        record('The link between B and C dropped.');

      }
      transfer('B', 'C', forwarded, scenario === 'disconnected' ? TRANSFER_MS - LINK_DROP_MS : TRANSFER_MS);
    }
  }
  return frames;
}
