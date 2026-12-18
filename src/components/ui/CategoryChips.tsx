import { MaterialIcons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { t } from '../../i18n';
import { colors, font, radius, spacing } from '../../theme';
import type { ServiceKind } from '../../types';
import { KIND_ICON, KIND_ORDER, kindLabel } from './labels';

export interface CategoryChipsProps {
  active: ServiceKind[];
  onToggle: (k: ServiceKind) => void;
  onClear: () => void;
}

export default function CategoryChips({ active, onToggle, onClear }: CategoryChipsProps) {
  return (
    <View style={styles.wrap}>
      {KIND_ORDER.map((k) => {
        const selected = active.includes(k);
        return (
          <Pressable
            key={k}
            accessibilityRole="button"
            onPress={() => onToggle(k)}
            style={[styles.chip, selected ? styles.chipOn : null]}
          >
            <MaterialIcons name={KIND_ICON[k]} size={18} color={colors.primary} />
            <Text style={styles.label}>{kindLabel(k)}</Text>
          </Pressable>
        );
      })}
      {active.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          onPress={onClear}
          style={[styles.chip, styles.clearChip]}
        >
          <Text style={styles.clearLabel}>{t('clear')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radius.chip,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chipOn: {
    borderColor: colors.primary,
    backgroundColor: colors.secondaryContainer,
  },
  label: {
    color: colors.text,
    fontSize: font.small,
    fontWeight: '600',
  },
  clearChip: {
    borderColor: colors.danger,
  },
  clearLabel: {
    color: colors.danger,
    fontSize: font.small,
    fontWeight: '600',
  },
});
