import { useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { SosReason } from '../types';
import { t } from '../i18n';
import { colors, font, radius, spacing } from '../theme';

interface HazardSheetProps {
  visible: boolean;
  onClose: () => void;
  onSubmit: (kind: SosReason, note: string) => void;
  busy?: boolean;
}

const HAZARD_KINDS: SosReason[] = [
  'accident',
  'breakdown',
  'flood',
  'unsafe',
  'other',
];

export default function HazardSheet({
  visible,
  onClose,
  onSubmit,
  busy,
}: HazardSheetProps) {
  const [kind, setKind] = useState<SosReason>('accident');
  const [note, setNote] = useState('');

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => undefined}>
          <View style={styles.handle} />
          <Text style={styles.title}>{t('hazards_title')}</Text>
          <Text style={styles.prompt}>{t('reason_title')}</Text>

          <View style={styles.chips}>
            {HAZARD_KINDS.map((item) => {
              const selected = item === kind;
              return (
                <Pressable
                  key={item}
                  onPress={() => setKind(item)}
                  style={[styles.chip, selected && styles.chipSelected]}
                >
                  <Text
                    style={[styles.chipText, selected && styles.chipTextSelected]}
                  >
                    {t(`reason_${item}`)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <TextInput
            style={styles.input}
            value={note}
            onChangeText={setNote}
            placeholder={t('hazard_note')}
            placeholderTextColor={colors.muted}
            multiline
            maxLength={280}
          />

          <Pressable
            onPress={() => onSubmit(kind, note)}
            disabled={busy}
            style={({ pressed }) => [
              styles.submit,
              busy && styles.submitDisabled,
              pressed && !busy && styles.submitPressed,
            ]}
          >
            <Text style={styles.submitText}>{t('report_hazard')}</Text>
          </Pressable>

          <Pressable onPress={onClose} style={styles.cancelButton}>
            <Text style={styles.cancelText}>{t('cancel')}</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    borderTopWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xl,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.border,
    marginBottom: spacing.md,
  },
  title: {
    color: colors.text,
    fontSize: font.h2,
    fontWeight: '700',
  },
  prompt: {
    color: colors.muted,
    fontSize: font.small,
    marginTop: spacing.sm,
    marginBottom: spacing.md,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  chip: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
    marginRight: spacing.sm,
    marginBottom: spacing.sm,
  },
  chipSelected: {
    backgroundColor: colors.warn,
    borderColor: colors.warn,
  },
  chipText: {
    color: colors.text,
    fontSize: font.small,
  },
  chipTextSelected: {
    color: colors.bg,
    fontWeight: '700',
  },
  input: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    color: colors.text,
    fontSize: font.body,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    minHeight: 72,
    textAlignVertical: 'top',
    marginBottom: spacing.lg,
  },
  submit: {
    backgroundColor: colors.warn,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  submitDisabled: {
    opacity: 0.5,
  },
  submitPressed: {
    opacity: 0.8,
  },
  submitText: {
    color: colors.bg,
    fontSize: font.h3,
    fontWeight: '700',
  },
  cancelButton: {
    paddingVertical: spacing.md,
    alignItems: 'center',
    marginTop: spacing.xs,
  },
  cancelText: {
    color: colors.muted,
    fontSize: font.body,
  },
});
