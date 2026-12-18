import { MaterialIcons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text } from 'react-native';

import { t } from '../../i18n';
import { colors, font, radius } from '../../theme';

export interface SosFabProps {
  onPress: () => void;
}

export default function SosFab({ onPress }: SosFabProps) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.fab}>
      <MaterialIcons name="emergency" size={22} color={colors.onErrorContainer} />
      <Text style={styles.label}>{t('sos')}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: 'absolute',
    right: 16,
    bottom: 96,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.errorContainer,
    borderRadius: radius.pill,
    paddingHorizontal: 20,
    paddingVertical: 14,
    elevation: 3,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  label: {
    color: colors.onErrorContainer,
    fontSize: font.h3,
    fontWeight: '800',
  },
});
