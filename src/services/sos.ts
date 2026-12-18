import { t } from '../i18n';
import { encodeEnvelope, makeEnvelope, type SosPayload } from '../lib/relay';
import { useAppStore } from '../store/useAppStore';
import type { DeviceFix, SosReason } from '../types';
import { deviceId, getBattery, initializeDeviceId } from './deviceHealth';
import { Nearby } from './nearby';
import { buildSosMessage, sendSosSms } from './sms';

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

export async function sendSos(reason: SosReason): Promise<string> {
  const store = useAppStore.getState();
  if (store.sosActive) return t('sos_sending');
  store.setSosActive(true);
  try {
    await initializeDeviceId();
    const { settings, contacts, fix: latest } = useAppStore.getState();
    const fix = freshFix(latest);
    const sendNearby = async () => {
      if (!settings.relayEnabled) return 0;
      const battery = await bounded(getBattery(), 120, { pct: null, charging: null });
      const payload: SosPayload = {
        fix, reason, peersSeen: [], batteryPct: battery.pct, charging: battery.charging,
        hasPhoto: false, hasAudio: false, note: null, evidenceId: null,
      };
      const packet = makeEnvelope('sos', deviceId(), settings.relayName, payload);
      return bounded(Nearby.broadcast(encodeEnvelope(packet)), 5200, 0);
    };
    const [count, sms] = await Promise.all([
      sendNearby(),
      sendSosSms(contacts, buildSosMessage({
        name: settings.relayName, reason, fix, sosNumber: settings.sosNumber,
      })),
    ]);
    const result = [count ? t('queued', { count }) : t('no_peer_send')];
    if (sms.sent) result.push(t('sos_sent_sms', { count: sms.sent }));
    else if (sms.reason === 'unknown') result.push(t('sms_unknown'));
    else if (sms.failed) result.push(t('sms_failed'));
    else result.push(t('no_sms_contact'));
    if (!fix) result.push(t('no_fix'));
    return result.join('\n');
  } catch {
    return t('sos_failed');
  } finally {
    store.setSosActive(false);
  }
}
