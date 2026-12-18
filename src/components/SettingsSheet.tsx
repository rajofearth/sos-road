import { useState } from 'react';
import { router } from 'expo-router';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';

import { t } from '../i18n';
import { colors, font, radius, spacing } from '../theme';
import { useAppStore } from '../store/useAppStore';
import {
  importDeviceContacts,
  newId,
  normalizePhone,
  persistContacts,
} from '../services/contacts';
import type { EmergencyContact, Lang } from '../types';

export interface SettingsSheetProps {
  visible: boolean;
  settings: {
    lang: Lang;
    relayEnabled: boolean;
    sharePosition: boolean;
    holdMs: number;
    sosNumber: string;
    relayName: string;
  };
  status: {
    nearbyAvailable: boolean;
    nearbyRunning: boolean;
    background: boolean;
  };
  onClose: () => void;
  onChange: (
    patch: Partial<{
      lang: Lang;
      relayEnabled: boolean;
    sharePosition: boolean;
      holdMs: number;
      sosNumber: string;
      relayName: string;
    }>
  ) => void;
  onOpenSettings: () => void;
}

const LANG_PILLS: { code: Lang; label: string }[] = [
  { code: 'en', label: 'EN' },
  { code: 'hi', label: 'HI' },
  { code: 'mr', label: 'MR' },
];

const HOLD_OPTIONS = [3000, 5000, 8000];

export default function SettingsSheet({
  visible,
  settings,
  status,
  onClose,
  onChange,
  onOpenSettings,
}: SettingsSheetProps) {
  const contacts = useAppStore((s) => s.contacts);
  const setContacts = useAppStore((s) => s.setContacts);
  const addContactAction = useAppStore((s) => s.addContact);
  const updateContactAction = useAppStore((s) => s.updateContact);
  const removeContactAction = useAppStore((s) => s.removeContact);
  const showToast = useAppStore((s) => s.showToast);

  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');

  const switchColors = {
    trackColor: { false: colors.borderLight, true: colors.primary },
  };

  const handleImport = async () => {
    const result = await importDeviceContacts();
    setContacts(result.contacts);
    await persistContacts(result.contacts);
    showToast(t('contacts_imported', { count: result.imported }));
  };

  const handleSaveContact = () => {
    const name = newName.trim();
    const phone = normalizePhone(newPhone);
    if (!name || !phone) return;
    const contact: EmergencyContact = {
      id: newId(),
      name,
      phone,
      isSos: true,
    };
    addContactAction(contact);
    void persistContacts(useAppStore.getState().contacts);
    setNewName('');
    setNewPhone('');
    setAddOpen(false);
  };

  const handleToggleSos = (contact: EmergencyContact, value: boolean) => {
    updateContactAction({ ...contact, isSos: value });
    void persistContacts(useAppStore.getState().contacts);
  };

  const handleRemove = (id: string) => {
    removeContactAction(id);
    void persistContacts(useAppStore.getState().contacts);
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <Pressable style={styles.backdrop} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>{t('settings_title')}</Text>
            <Pressable onPress={onClose} hitSlop={12}>
              <MaterialIcons name="close" size={24} color={colors.muted} />
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
          >
            <Text style={styles.label}>{t('language')}</Text>
            <View style={styles.pillRow}>
              {LANG_PILLS.map((pill) => {
                const active = settings.lang === pill.code;
                return (
                  <Pressable
                    key={pill.code}
                    style={[
                      styles.pill,
                      active ? styles.pillOn : styles.pillIdle,
                    ]}
                    onPress={() => onChange({ lang: pill.code })}
                  >
                    <Text
                      style={[
                        styles.pillText,
                        active ? styles.pillTextOn : null,
                      ]}
                    >
                      {pill.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.label}>{t('sos_number')}</Text>
            <TextInput
              style={styles.input}
              value={settings.sosNumber}
              onChangeText={(value) => onChange({ sosNumber: value })}
              placeholder={t('sos_number')}
              placeholderTextColor={colors.muted}
              keyboardType="phone-pad"
            />

            <Text style={styles.label}>{t('hold_duration')}</Text>
            <View style={styles.pillRow}>
              {HOLD_OPTIONS.map((ms) => {
                const active = settings.holdMs === ms;
                return (
                  <Pressable
                    key={ms}
                    style={[
                      styles.pill,
                      active ? styles.pillOn : styles.pillIdle,
                    ]}
                    onPress={() => onChange({ holdMs: ms })}
                  >
                    <Text
                      style={[
                        styles.pillText,
                        active ? styles.pillTextOn : null,
                      ]}
                    >
                      {t('seconds', { n: ms / 1000 })}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text style={styles.rowTitle}>{t('relay_title')}</Text>
                <Text style={styles.rowDesc}>{t('relay_desc')}</Text>
              </View>
              <Switch
                value={settings.relayEnabled}
                onValueChange={(value) => onChange({ relayEnabled: value })}
                {...switchColors}
              />
            </View>
            {settings.relayEnabled && <View style={styles.row}>
              <View style={styles.rowText}>
                <Text style={styles.rowTitle}>{t('position_title')}</Text>
                <Text style={styles.rowDesc}>{t('position_desc')}</Text>
              </View>
              <Switch value={!!settings.sharePosition}
                onValueChange={sharePosition => onChange({ sharePosition })} {...switchColors} />
            </View>}
            {status.background ? (
              <Text style={styles.statusLine}>{t('background_on')}</Text>
            ) : null}

            <Text style={styles.label}>{t('contacts_title')}</Text>
            <View style={styles.pillRow}>
              <Pressable style={styles.contactBtn} onPress={handleImport}>
                <Text style={styles.contactBtnText}>{t('import_contacts')}</Text>
              </Pressable>
              <Pressable
                style={styles.contactBtn}
                onPress={() => setAddOpen((open) => !open)}
              >
                <Text style={styles.contactBtnText}>{t('add_manually')}</Text>
              </Pressable>
            </View>

            {addOpen ? (
              <View style={styles.form}>
                <TextInput
                  style={styles.input}
                  value={newName}
                  onChangeText={setNewName}
                  placeholder={t('name')}
                  placeholderTextColor={colors.muted}
                />
                <TextInput
                  style={styles.input}
                  value={newPhone}
                  onChangeText={setNewPhone}
                  placeholder={t('phone')}
                  placeholderTextColor={colors.muted}
                />
                <Pressable
                  style={styles.formSave}
                  onPress={handleSaveContact}
                >
                  <Text style={styles.formSaveText}>{t('save')}</Text>
                </Pressable>
              </View>
            ) : null}

            {contacts.length === 0 ? (
              <Text style={styles.statusLine}>{t('no_contacts')}</Text>
            ) : (
              contacts.map((contact) => (
                <View key={contact.id} style={styles.contactRow}>
                  <View style={styles.contactAvatar}>
                    <MaterialIcons
                      name="person"
                      size={18}
                      color={colors.onSecondaryContainer}
                    />
                  </View>
                  <View style={styles.contactInfo}>
                    <Text style={styles.contactName} numberOfLines={1}>
                      {contact.name}
                    </Text>
                    <Text style={styles.contactPhone} numberOfLines={1}>
                      {contact.phone}
                    </Text>
                  </View>
                  <Switch
                    value={contact.isSos}
                    onValueChange={(value) => handleToggleSos(contact, value)}
                    {...switchColors}
                  />
                  <Pressable onPress={() => handleRemove(contact.id)} hitSlop={8}>
                    <MaterialIcons
                      name="delete"
                      size={20}
                      color={colors.muted}
                    />
                  </Pressable>
                </View>
              ))
            )}

            <Pressable
              style={({ pressed }) => [
                styles.selfTestRow,
                pressed && styles.selfTestRowPressed,
              ]}
              onPress={() => { onClose(); router.push('/meshtest'); }}
            >
              <MaterialIcons
                name="wifi-tethering"
                size={20}
                color={colors.primary}
              />
              <View style={styles.rowText}>
                <Text style={styles.rowTitle}>{t('practice')}</Text>
                <Text style={styles.rowDesc}>
                  {t('practice_desc')}
                </Text>
              </View>
            </Pressable>

            <Text style={styles.attribution}>{t('map_attribution')}</Text>

            <Pressable style={styles.textButton} onPress={onOpenSettings}>
              <Text style={styles.textButtonText}>
                {t('perm_open_settings')}
              </Text>
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.overlay,
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.cardLarge,
    borderTopRightRadius: radius.cardLarge,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xl,
    maxHeight: '80%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  title: {
    color: colors.text,
    fontSize: font.h2,
    fontWeight: '700',
  },
  content: {
    gap: spacing.md,
    paddingBottom: spacing.md,
  },
  label: {
    color: colors.muted,
    fontSize: font.small,
    fontWeight: '600',
    textTransform: 'uppercase',
  },
  pillRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  pill: {
    flex: 1,
    borderRadius: radius.pill,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
  },
  pillIdle: {
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  pillOn: {
    backgroundColor: colors.secondaryContainer,
  },
  pillText: {
    color: colors.muted,
    fontSize: font.body,
    fontWeight: '600',
  },
  pillTextOn: {
    color: colors.onSecondaryContainer,
  },
  input: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.borderLight,
    borderRadius: radius.md,
    color: colors.text,
    fontSize: font.body,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  rowText: {
    flex: 1,
  },
  rowTitle: {
    color: colors.text,
    fontSize: font.body,
    fontWeight: '600',
  },
  rowDesc: {
    color: colors.muted,
    fontSize: font.small,
    marginTop: 2,
  },
  statusLine: {
    color: colors.muted,
    fontSize: font.small,
  },
  contactBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.borderLight,
    borderRadius: radius.sm,
    paddingVertical: spacing.sm,
    alignItems: 'center',
  },
  contactBtnText: {
    color: colors.text,
    fontSize: font.small,
    fontWeight: '600',
  },
  form: {
    gap: spacing.xs,
  },
  formSave: {
    alignSelf: 'flex-start',
    backgroundColor: colors.secondaryContainer,
    borderRadius: radius.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  formSaveText: {
    color: colors.onSecondaryContainer,
    fontSize: font.small,
    fontWeight: '600',
  },
  contactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  contactAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.tertiaryContainer,
    alignItems: 'center',
    justifyContent: 'center',
  },
  contactInfo: {
    flex: 1,
  },
  contactName: {
    color: colors.text,
    fontSize: font.body,
    fontWeight: '700',
  },
  contactPhone: {
    color: colors.muted,
    fontSize: font.small,
    marginTop: 2,
  },
  attribution: {
    color: colors.muted,
    fontSize: font.tiny,
    textAlign: 'center',
  },
  selfTestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderWidth: 1,
    borderColor: colors.borderLight,
    borderRadius: radius.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  selfTestRowPressed: {
    backgroundColor: colors.surfaceAlt,
  },
  textButton: {
    alignItems: 'center',
    paddingVertical: spacing.sm,
  },
  textButtonText: {
    color: colors.primary,
    fontSize: font.body,
    fontWeight: '600',
  },
});
