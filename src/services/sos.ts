import { t } from '../i18n';
import { et } from '../i18n/emergency';
import { encodeEnvelope, makeEnvelope, type SosPayload } from '../lib/relay';
import { useAppStore } from '../store/useAppStore';
import type { DeviceFix, SosReason } from '../types';
import { deviceId, getBattery, initializeDeviceId } from './deviceHealth';
import { sendEmergencyTexts } from './directSms';
import { Nearby } from './nearby';
import { buildSosMessage, openTextComposer, sosRecipients } from './sms';
import { composerTargets, useSosSession, type SosSession } from './sosSession';

export function freshFix(fix: DeviceFix | null): DeviceFix | null {
  if (!fix) return null;
  const age = Date.now() - fix.timestamp;
  return age >= 0 && age <= 120000 ? fix : null;
}

async function bounded<T>(task: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([task.catch(() => fallback), new Promise<T>(resolve => {
      timer = setTimeout(() => resolve(fallback), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

// Both are explicit opt-ins in Settings and default to false.
function flags(): { directSms: boolean; captureEvidence: boolean } {
  const s = useAppStore.getState().settings;
  return { directSms: s.directSms === true, captureEvidence: s.captureEvidence === true };
}

function newSessionId(): string {
  return `sos-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function messageFor(session: SosSession, fix: DeviceFix | null): string {
  const { settings } = useAppStore.getState();
  return buildSosMessage({
    name: settings.relayName, reason: session.reason, fix, sosNumber: settings.sosNumber,
    batteryPct: session.batteryPct, test: session.test,
  });
}

async function broadcastSos(session: SosSession, fix: DeviceFix | null): Promise<void> {
  const live = useSosSession.getState();
  const { settings, peers } = useAppStore.getState();
  if (session.test) {
    live.setRadio({ state: 'test', count: 0, peersInRange: peers.length });
    return;
  }
  if (!settings.relayEnabled) {
    live.setRadio({ state: 'off', count: 0 });
    return;
  }
  live.setRadio({ state: 'sending' });
  const payload: SosPayload = {
    fix, reason: session.reason, peersSeen: [], batteryPct: session.batteryPct, charging: session.charging,
    hasPhoto: false, hasAudio: false, note: null, evidenceId: null,
  };
  try {
    const packet = makeEnvelope('sos', deviceId(), settings.relayName, payload);
    const count = await bounded(Nearby.broadcast(encodeEnvelope(packet)), 5200, 0);
    useSosSession.getState().setRadio({ state: count > 0 ? 'sent' : 'none', count, lastAt: Date.now() });
  } catch {
    useSosSession.getState().setRadio({ state: 'failed', count: 0, lastAt: Date.now() });
  }
}

async function startDirectTexts(sessionId: string, numbers: string[], message: string): Promise<void> {
  const mine = () => useSosSession.getState().session?.id === sessionId;
  useSosSession.getState().setAllRecipients('sending');
  let outcome: 'unsupported' | 'denied' | 'started' | 'error';
  try {
    outcome = await sendEmergencyTexts(numbers, message, (number, state) => {
      // delivery reports can arrive minutes later; never let them touch a newer SOS
      if (mine()) useSosSession.getState().setRecipient(number, state);
    });
  } catch {
    outcome = 'error';
  }
  if (!mine()) return;
  const after = useSosSession.getState();
  after.setTexts({ direct: outcome });
  // nothing was handed to the radio, so put recipients back to waiting for the tap fallback
  if (outcome !== 'started') after.setAllRecipients('waiting', r => r.state === 'sending', true);
}

/**
 * Starts an SOS: one radio broadcast right away, direct texts only when the user
 * opted in, and a live session the panel renders. It never opens Messages itself.
 * A test run sends nothing to anyone and says so on every channel.
 * Returns a short summary for callers that still want text.
 */
export async function sendSos(reason: SosReason, options: { test?: boolean } = {}): Promise<string> {
  const store = useAppStore.getState();
  if (store.sosActive) return t('sos_sending');
  store.setSosActive(true);
  try {
    await initializeDeviceId();
    const test = options.test === true;
    const { contacts, fix: latest, peers } = useAppStore.getState();
    const fix = freshFix(latest);
    const recipients = sosRecipients(contacts);
    const { directSms, captureEvidence } = flags();
    const mode = recipients.length === 0 ? 'none' : directSms ? 'direct' : 'tap';
    const session: SosSession = {
      id: newSessionId(),
      startedAt: Date.now(),
      reason,
      test,
      fixAtSend: fix,
      batteryPct: null,
      charging: null,
      message: '',
      radio: { state: 'sending', count: 0, lastAt: null, peersInRange: peers.length },
      texts: {
        mode,
        direct: mode === 'direct' ? (test ? 'test' : 'pending') : 'pending',
        composer: 'idle',
        recipients: recipients.map(r => ({ ...r, state: 'waiting' as const })),
      },
      evidence: {
        enabled: captureEvidence, state: captureEvidence ? 'starting' : 'off',
        incidentId: null, photos: 0, audioMs: 0, audioStartedAt: null, cameraOn: false, errors: [],
      },
    };
    useSosSession.getState().begin(session);

    const battery = await bounded(getBattery(), 120, { pct: null, charging: null });
    session.batteryPct = battery.pct;
    session.charging = battery.charging;
    session.message = messageFor(session, fix);
    useSosSession.getState().patch({ batteryPct: battery.pct, charging: battery.charging, message: session.message });

    const numbers = recipients.map(r => r.number);
    await Promise.all([
      broadcastSos(session, fix),
      mode === 'direct' && !test ? startDirectTexts(session.id, numbers, session.message) : Promise.resolve(),
    ]);

    const live = useSosSession.getState().session ?? session;
    const result: string[] = [];
    if (test) result.push(et('radio_test', { count: live.radio.peersInRange }));
    else result.push(live.radio.count ? t('queued', { count: live.radio.count }) : t('no_peer_send'));
    if (mode === 'none') result.push(t('no_sms_contact'));
    else if (mode === 'direct' && test) result.push(et('texts_test', { count: numbers.length }));
    else if (mode === 'direct' && live.texts.direct === 'started') result.push(et('texts_direct', { count: numbers.length }));
    else result.push(et('texts_tap'));
    if (!fix) result.push(t('no_fix'));
    return result.join('\n');
  } catch {
    return t('sos_failed');
  } finally {
    store.setSosActive(false);
  }
}

/** User tapped "Send again": rebroadcast with the newest location. */
export async function resendNearby(): Promise<void> {
  const session = useSosSession.getState().session;
  if (!session || session.radio.state === 'sending') return;
  const fix = freshFix(useAppStore.getState().fix) ?? session.fixAtSend;
  await broadcastSos(session, fix);
}

/**
 * User tapped "Text contacts": open Messages with the SOS text, using the newest
 * location. In a test the text starts with a TEST line and still needs Send.
 */
export async function openSosComposer(): Promise<void> {
  const live = useSosSession.getState();
  const session = live.session;
  if (!session) return;
  const fix = freshFix(useAppStore.getState().fix) ?? session.fixAtSend;
  const targets = composerTargets(session.texts);
  const outcome = await openTextComposer(targets, messageFor(session, fix));
  const after = useSosSession.getState();
  if (!after.session || after.session.id !== session.id) return;
  after.setTexts({ composer: outcome });
  // iOS 'sent' means the user pressed Send in Messages; it is still not a delivery receipt
  if (outcome === 'sent' && !session.test) after.setAllRecipients('sent', r => targets.includes(r.number));
}

export function endSos(): void {
  useSosSession.getState().end();
}
