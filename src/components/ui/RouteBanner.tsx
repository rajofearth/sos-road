import { MaterialIcons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';

import { t } from '../../i18n';
import { formatDistance, formatEta } from '../../lib/geo';
import { clearRoutePlan } from '../../services/routePlan';
import { useAppStore } from '../../store/useAppStore';
import { colors, font, radius, spacing } from '../../theme';

export interface RouteBannerProps {
  style?: StyleProp<ViewStyle>;
}

export default function RouteBanner({ style }: RouteBannerProps): ReactNode {
  const route = useAppStore((s) => s.route);
  if (!route) return null;

  const meta = [formatDistance(route.distanceM), formatEta(route.durationS)]
    .filter((part) => part.length > 0)
    .join(' · ');

  return (
    <View style={[styles.card, style]}>
      <View style={styles.dot} />
      <Text style={styles.label} numberOfLines={1}>
        {t('route')}
      </Text>
      <View style={styles.spacer} />
      {meta.length > 0 ? (
        <Text style={styles.meta} numberOfLines={1}>
          {meta}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('clear')}
        onPress={clearRoutePlan}
        hitSlop={8}
        style={styles.close}
      >
        <MaterialIcons name="close" size={18} color={colors.muted} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  dot: {
    width: 12,
    height: 12,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  label: {
    color: colors.text,
    fontSize: font.body,
    fontWeight: '700',
  },
  spacer: {
    flex: 1,
  },
  meta: {
    color: colors.muted,
    fontSize: font.small,
  },
  close: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
