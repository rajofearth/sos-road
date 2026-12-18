import * as SMS from 'expo-sms';

import type { DeviceFix, EmergencyContact } from '../types';

export function buildSosMessage(opts: {
  name: string;
  reason: string;
  fix: DeviceFix | null;
  sosNumber: string;
  batteryPct?: number | null;
  test?: boolean;
}): string {
  const { name, reason, fix, sosNumber, batteryPct, test } = opts;
  const location = fix
    ? `https://maps.google.com/?q=${fix.lat},${fix.lng}` +
      (fix.accuracyM != null ? ` (within ${Math.round(fix.accuracyM)} m)` : '')
    : '(location unavailable)';
  return [
    test ? 'TEST ONLY, NOT AN EMERGENCY. Please ignore.' : null,
    `SOS from ${name}.`,
    `Reason: ${reason}.`,
    `Location: ${location}`,
    batteryPct != null ? `Battery: ${batteryPct}%.` : null,
    `Emergency number: ${sosNumber}.`,
  ].filter((line): line is string => line !== null).join('\n');
}

// SOS contacts, one entry per distinct number, keeping the first name seen.
export function sosRecipients(contacts: EmergencyContact[]): { number: string; name: string }[] {
  const seen = new Set<string>();
  const out: { number: string; name: string }[] = [];
  for (const c of contacts) {
    const digits = normalize(c.phone ?? '');
    if (!c.isSos || !digits || seen.has(digits)) continue;
    seen.add(digits);
    out.push({ number: c.phone, name: c.name || c.phone });
  }
  return out;
}

export type ComposerOutcome = 'sent' | 'opened' | 'cancelled' | 'unavailable';

// Opens the system Messages composer. Only call this from a user tap: it takes
// the user out of the app. Android never reports what happened ('opened').
export async function openTextComposer(numbers: string[], message: string): Promise<ComposerOutcome> {
  if (numbers.length === 0) return 'unavailable';
  try {
    if (!(await SMS.isAvailableAsync())) return 'unavailable';
    const { result } = await SMS.sendSMSAsync(numbers, message);
    if (result === 'sent') return 'sent';
    if (result === 'cancelled') return 'cancelled';
    return 'opened';
  } catch {
    return 'unavailable';
  }
}

/** @deprecated SOS no longer opens Messages by itself; use openTextComposer from a tap. */
export async function sendSosSms(
  contacts: EmergencyContact[],
  message: string
): Promise<{ sent: number; failed: number; reason?: string }> {
  const numbers = sosRecipients(contacts).map((r) => r.number);
  if (numbers.length === 0) return { sent: 0, failed: 0 };
  const outcome = await openTextComposer(numbers, message);
  if (outcome === 'sent') return { sent: numbers.length, failed: 0 };
  if (outcome === 'opened') return { sent: 0, failed: 0, reason: 'unknown' };
  return { sent: 0, failed: numbers.length, reason: outcome === 'cancelled' ? 'cancelled' : 'no-permission' };
}

function normalize(phone: string): string {
  return phone.replace(/\D/g, '');
}
