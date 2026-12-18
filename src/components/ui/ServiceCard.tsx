import { MaterialIcons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { t } from '../../i18n';
import { formatDistance } from '../../lib/geo';
import { colors, font, radius, spacing } from '../../theme';
import type { Service } from '../../types';
import Badge from './Badge';
import { KIND_ICON, kindLabel } from './labels';

export interface ServiceCardProps {
  service: Service;
  onPress: (s: Service) => void;
}

export default function ServiceCard({ service, onPress }: ServiceCardProps) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => onPress(service)}
      style={styles.card}
    >
      <View style={styles.tile}>
        <MaterialIcons name={KIND_ICON[service.kind]} size={24} color={colors.onSecondaryContainer} />
      </View>
      <View style={styles.middle}>
        <Text style={styles.name} numberOfLines={1}>
          {service.name}
        </Text>
        {service.address ? (
          <Text style={styles.address} numberOfLines={2}>
            {service.address}
          </Text>
        ) : null}
        <View style={styles.badges}>
          <Badge label={kindLabel(service.kind)} />
          {service.distanceMeters != null ? (
            <Badge label={t('km_away_template', { distance: formatDistance(service.distanceMeters) })} />
          ) : null}
          {service.phone ? <Badge label={t('call_ready')} /> : null}
        </View>
      </View>
      <MaterialIcons name="chevron-right" size={24} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: colors.white,
    borderRadius: radius.card,
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
    padding: spacing.md,
    elevation: 1,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  tile: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: colors.secondaryContainer,
    alignItems: 'center',
    justifyContent: 'center',
  },
  middle: {
    flex: 1,
  },
  name: {
    color: colors.text,
    fontSize: font.title,
    fontWeight: '700',
  },
  address: {
    color: colors.muted,
    fontSize: font.body,
    marginTop: 2,
  },
  badges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: 6,
  },
});
