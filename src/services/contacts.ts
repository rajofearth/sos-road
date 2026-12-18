import * as Contacts from 'expo-contacts/legacy';

import type { EmergencyContact } from '../types';
import { loadJSON, saveJSON, StorageKeys } from '../lib/storage';

export function normalizePhone(raw: string): string {
  if (!raw) return '';
  const hasPlus = raw.trim().startsWith('+');
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15 || /[^+0-9 ().-]/.test(raw)) return '';
  const core = digits;
  return hasPlus ? `+${core}` : core;
}

export function newId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export async function loadContacts(): Promise<EmergencyContact[]> {
  return loadJSON<EmergencyContact[]>(StorageKeys.contacts, []);
}

export async function persistContacts(
  contacts: EmergencyContact[]
): Promise<void> {
  await saveJSON(StorageKeys.contacts, contacts);
}

export async function importDeviceContacts(): Promise<{
  imported: number;
  contacts: EmergencyContact[];
}> {
  const existing = await loadContacts();

  try {
    const permission = await Contacts.requestPermissionsAsync();
    if (!permission.granted) {
      return { imported: 0, contacts: existing };
    }

    const { data } = await Contacts.getContactsAsync({
      fields: [Contacts.Fields.PhoneNumbers, Contacts.Fields.Name],
      pageSize: 1000,
    });

    const byPhone = new Map<string, EmergencyContact>();
    for (const contact of existing) {
      const key = normalizePhone(contact.phone);
      if (key && !byPhone.has(key)) byPhone.set(key, contact);
    }

    let imported = 0;
    for (const contact of data) {
      const phones = contact.phoneNumbers ?? [];
      for (const phone of phones) {
        const raw = phone.number ?? phone.digits ?? '';
        const key = normalizePhone(raw);
        if (!key || byPhone.has(key)) continue;
        const name = (contact.name ?? '').trim() || raw.trim() || key;
        byPhone.set(key, { id: newId(), name, phone: key, isSos: false });
        imported += 1;
      }
    }

    const merged = Array.from(byPhone.values());
    await persistContacts(merged);
    return { imported, contacts: merged };
  } catch {
    return { imported: 0, contacts: existing };
  }
}
