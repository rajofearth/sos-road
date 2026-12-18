// Opt-in direct emergency texts on Android: sends through the phone's SIM without
// opening a messaging app. Nothing here asks for permission during an emergency, retries
// on its own, or stores anything beyond memory. See modules/sos-nearby/README.md.
import { requireOptionalNativeModule } from 'expo-modules-core';
import { PermissionsAndroid, Platform } from 'react-native';

export type DirectSmsState = 'sending' | 'sent' | 'delivered' | 'failed' | 'unknown';
export type DirectSmsStart = 'unsupported' | 'denied' | 'started';
export type DirectSmsCapability = 'ready' | 'unsupported' | 'denied' | 'noSim';
export interface DirectSmsDetail {
  /** Why a text failed or is unknown, e.g. noService, radioOff, carrierRejected, timeout. */
  reason?: string;
}
export type DirectSmsUpdate = (
  number: string,
  state: DirectSmsState,
  detail?: DirectSmsDetail
) => void;

interface StatusEvent {
  batchId: string;
  token: string;
  state: string;
  reason?: string;
}

export interface DirectSmsNative {
  directSmsCapability(): string;
  sendDirectSms(batchId: string, token: string, number: string, message: string): Promise<string>;
  addListener(name: 'onSmsStatus', listener: (event: StatusEvent) => void): { remove(): void };
}

export interface DirectSmsDeps {
  os: string;
  native: DirectSmsNative | null;
  requestPermission(): Promise<boolean>;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

/** No "sent" report within this time means the text may or may not have left the phone. */
export const SENT_TIMEOUT_MS = 60_000;
/** Delivery reports later than this are ignored; the last reported state stands. */
export const DELIVERY_WINDOW_MS = 10 * 60_000;
/** A repeat call with the same number and message inside this window joins the first send. */
export const DUPLICATE_WINDOW_MS = 60_000;

const NEXT: Record<DirectSmsState, DirectSmsState[]> = {
  sending: ['sent', 'delivered', 'failed', 'unknown'],
  // A late native report beats the timeout's guess.
  unknown: ['sent', 'delivered', 'failed'],
  sent: ['delivered', 'failed'],
  delivered: [],
  failed: [],
};

interface Recipient {
  key: string;
  number: string;
  message: string;
  token: string;
  startedAt: number;
  state: DirectSmsState;
  listeners: Set<DirectSmsUpdate>;
  timers: unknown[];
}

export function normalizeNumber(number: string): string {
  const trimmed = number.trim();
  const digits = trimmed.replace(/\D/g, '');
  return trimmed.startsWith('+') ? `+${digits}` : digits;
}

export function createDirectSms(deps: DirectSmsDeps) {
  const byToken = new Map<string, Recipient>();
  const byKey = new Map<string, Recipient>();
  let subscription: { remove(): void } | null = null;
  let counter = 0;

  const native = (): DirectSmsNative | null =>
    deps.os === 'android' &&
    deps.native != null &&
    typeof deps.native.sendDirectSms === 'function' &&
    typeof deps.native.directSmsCapability === 'function'
      ? deps.native
      : null;

  function getDirectSmsCapability(): DirectSmsCapability {
    const module = native();
    if (!module) return 'unsupported';
    try {
      const value = module.directSmsCapability();
      return value === 'ready' || value === 'denied' || value === 'noSim' ? value : 'unsupported';
    } catch {
      return 'unsupported';
    }
  }

  /** For an explicit Settings action only. Resolves true once SEND_SMS is granted. */
  async function requestDirectSmsPermission(): Promise<boolean> {
    const capability = getDirectSmsCapability();
    if (capability === 'unsupported') return false;
    if (capability !== 'denied') return true;
    try {
      return await deps.requestPermission();
    } catch {
      return false;
    }
  }

  function update(recipient: Recipient, state: DirectSmsState, reason?: string): void {
    if (!NEXT[recipient.state].includes(state)) return;
    recipient.state = state;
    notify(recipient, reason);
  }

  function notify(recipient: Recipient, reason?: string): void {
    const state = recipient.state;
    const detail = reason ? { reason } : undefined;
    for (const listener of recipient.listeners) {
      try {
        listener(recipient.number, state, detail);
      } catch {
        // One caller's broken callback must not stop the others hearing about the text.
      }
    }
  }

  function release(recipient: Recipient): void {
    recipient.timers.forEach((timer) => deps.clearTimer(timer));
    byToken.delete(recipient.token);
    if (byKey.get(recipient.key) === recipient) byKey.delete(recipient.key);
    recipient.listeners.clear();
    if (byToken.size === 0 && subscription) {
      subscription.remove();
      subscription = null;
    }
  }

  function onStatus(event: StatusEvent): void {
    // Unknown tokens are leftovers from an earlier batch or JS session.
    const recipient = event && byToken.get(event.token);
    if (!recipient) return;
    if (event.state === 'sent' || event.state === 'delivered' || event.state === 'failed') {
      update(recipient, event.state, event.reason);
    }
  }

  async function dispatch(module: DirectSmsNative, batchId: string, recipients: Recipient[]) {
    for (const recipient of recipients) {
      try {
        const result = await module.sendDirectSms(
          batchId,
          recipient.token,
          recipient.number,
          recipient.message
        );
        if (result !== 'started') update(recipient, 'failed', result || 'error');
      } catch {
        // The bridge failed around the call, so whether the radio got it is not known.
        update(recipient, 'unknown', 'nativeError');
      }
    }
  }

  /**
   * Starts one text per distinct number. Resolves 'unsupported' (not Android, module or
   * telephony missing, no ready SIM) or 'denied' (SEND_SMS not granted) without sending
   * anything; otherwise 'started', after onUpdate has already had 'sending' for each number.
   */
  async function sendEmergencyTexts(
    numbers: string[],
    message: string,
    onUpdate: DirectSmsUpdate
  ): Promise<DirectSmsStart> {
    const module = native();
    if (!module) return 'unsupported';
    const capability = getDirectSmsCapability();
    if (capability === 'denied') return 'denied';
    if (capability !== 'ready') return 'unsupported';

    const now = deps.now();
    const batchId = `b${now.toString(36)}${(counter += 1).toString(36)}`;
    const fresh: Recipient[] = [];
    const seen = new Set<string>();

    for (const number of numbers) {
      const key = normalizeNumber(number);
      if (seen.has(key)) continue;
      seen.add(key);
      if (key.replace('+', '').length < 3 || !message.trim()) {
        try {
          onUpdate(number, 'failed', { reason: message.trim() ? 'invalidNumber' : 'emptyMessage' });
        } catch {}
        continue;
      }

      const previous = byKey.get(key);
      if (
        previous &&
        previous.message === message &&
        now - previous.startedAt < DUPLICATE_WINDOW_MS &&
        previous.state !== 'failed' &&
        previous.state !== 'unknown'
      ) {
        // A double tap or re-render: follow the text already on its way instead of sending twice.
        previous.listeners.add(onUpdate);
        try {
          onUpdate(previous.number, previous.state);
        } catch {}
        continue;
      }

      const recipient: Recipient = {
        key,
        number,
        message,
        token: `${batchId}n${fresh.length}`,
        startedAt: now,
        state: 'sending',
        listeners: new Set([onUpdate]),
        timers: [],
      };
      fresh.push(recipient);
    }

    if (fresh.length === 0) return 'started';
    if (!subscription) subscription = module.addListener('onSmsStatus', onStatus);

    for (const recipient of fresh) {
      byKey.set(recipient.key, recipient);
      byToken.set(recipient.token, recipient);
      recipient.timers.push(
        deps.setTimer(() => {
          if (recipient.state === 'sending') update(recipient, 'unknown', 'timeout');
        }, SENT_TIMEOUT_MS),
        deps.setTimer(() => release(recipient), DELIVERY_WINDOW_MS)
      );
      notify(recipient);
    }

    void dispatch(module, batchId, fresh);
    return 'started';
  }

  return { getDirectSmsCapability, requestDirectSmsPermission, sendEmergencyTexts };
}

const directSms = createDirectSms({
  os: Platform.OS,
  native: (() => {
    try {
      return requireOptionalNativeModule<DirectSmsNative>('SosNearby');
    } catch {
      return null;
    }
  })(),
  async requestPermission() {
    const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.SEND_SMS);
    return result === PermissionsAndroid.RESULTS.GRANTED;
  },
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
});

export const { getDirectSmsCapability, requestDirectSmsPermission, sendEmergencyTexts } = directSms;
