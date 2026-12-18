import * as SMS from 'expo-sms';

import type { DeviceFix, EmergencyContact } from '../types';

export function buildSosMessage(opts: {
  name: string;
  reason: string;
  fix: DeviceFix | null;

  sosNumber: string;
}): string {
  const { name, reason, fix, sosNumber } = opts;
  const location = fix
    ? `https://maps.google.com/?q=${fix.lat},${fix.lng}`
    : '(location unavailable)';
  return [
    `SOS from ${name}.`,
    `Reason: ${reason}.`,
    `Location: ${location}`,

    `Emergency number: ${sosNumber}.`,
  ].join('\n');
}

export async function sendSosSms(
  contacts: EmergencyContact[],
  message: string
): Promise<{ sent: number; failed: number; reason?: string }> {
  const targets = contacts.filter((c) => c.isSos && normalize(c.phone));
  const numbers = [...new Set(targets.map((c) => c.phone))];

  if (numbers.length === 0) {
    return { sent: 0, failed: 0 };
  }

  try {
    const available = await SMS.isAvailableAsync();
    if (!available) {
      return {
        sent: 0,
        failed: numbers.length,
        reason: 'no-permission',
      };
    }

    const { result } = await SMS.sendSMSAsync(numbers, message);
    if (result === 'sent') {
      return { sent: numbers.length, failed: 0 };
    }
    if (result === 'unknown') return { sent: 0, failed: 0, reason: 'unknown' };
    return { sent: 0, failed: numbers.length, reason: 'cancelled' };
  } catch {
    return { sent: 0, failed: numbers.length };
  }
}

function normalize(phone: string): string {
  return phone.replace(/\D/g, '');
}
