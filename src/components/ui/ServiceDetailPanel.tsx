import { MaterialIcons } from '@expo/vector-icons';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { t } from '../../i18n';
import { formatDistance, formatEta } from '../../lib/geo';
import { clearRoutePlan, planRouteTo } from '../../services/routePlan';
import { useAppStore } from '../../store/useAppStore';
import { colors, font, radius, spacing } from '../../theme';
import type { Service } from '../../types';
import { kindColor, kindLabel } from './labels';

export interface ServiceDetailPanelProps {
  service: Service | null;
  onClose: () => void;
}

export default function ServiceDetailPanel({
  service,
  onClose,
}: ServiceDetailPanelProps) {
  const route = useAppStore((s) => s.route);

  if (!service) return null;

  const phone = service.phone && /^\+?[0-9 ().-]+$/.test(service.phone) ? service.phone : null;
  const website = service.website && /^https?:\/\//i.test(service.website) ? service.website : null;
  const telUrl = phone ? `tel:${phone.replace(/\s+/g, '')}` : null;
  const activeRoute = route && route.serviceId === service.id ? route : null;

  const meta = [
    kindLabel(service.kind),
    formatDistance(service.distanceMeters),
  ]
    .filter((part) => part.length > 0)
    .join(' · ');

  const routeLine = activeRoute
    ? [
        t('route'),
        formatDistance(activeRoute.distanceM),
        formatEta(activeRoute.durationS),
      ]
        .filter((part) => part.length > 0)
        .join(' · ')
    : '';

  const openPhone = () => {
    if (telUrl) void Linking.openURL(telUrl).catch(() => undefined);
  };

  const openWebsite = () => {
    if (website) void Linking.openURL(website).catch(() => undefined);
  };

  return (
    <View style={styles.root}>
      <View style={styles.titleRow}>
        <Pressable
          accessibilityRole="button"
          onPress={onClose}
          style={styles.backBtn}
          hitSlop={6}
        >
          <MaterialIcons name="arrow-back" size={22} color={colors.text} />
        </Pressable>
        <Text style={styles.name} numberOfLines={1}>
          {service.name}
        </Text>
      </View>

      <View style={styles.metaRow}>
        <View
          style={[styles.dot, { backgroundColor: kindColor(service.kind) }]}
        />
        <Text style={styles.metaText} numberOfLines={1}>
          {meta}
        </Text>
      </View>

      {phone ? (
        <Pressable
          accessibilityRole="button"
          onPress={openPhone}
          style={styles.row}
        >
          <MaterialIcons name="call" size={18} color={colors.primary} />
          <Text style={styles.phoneText}>{phone}</Text>
        </Pressable>
      ) : null}

      {service.address ? (
        <View style={styles.row}>
          <MaterialIcons name="place" size={18} color={colors.muted} />
          <Text style={styles.mutedText} numberOfLines={2}>
            {service.address}
          </Text>
        </View>
      ) : null}

      {service.hours ? (
        <View style={styles.row}>
          <MaterialIcons name="schedule" size={18} color={colors.muted} />
          <Text style={styles.mutedText}>{service.hours}</Text>
        </View>
      ) : null}

      {website ? (
        <Pressable
          accessibilityRole="link"
          onPress={openWebsite}
          style={styles.row}
        >
          <MaterialIcons name="language" size={18} color={colors.accent} />
          <Text style={styles.websiteText} numberOfLines={1}>
            {website}
          </Text>
        </Pressable>
      ) : null}

      {activeRoute ? (
        <View style={styles.routeRow}>
          <Text style={styles.mutedText} numberOfLines={1}>
            {routeLine}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={clearRoutePlan}
            hitSlop={8}
          >
            <Text style={styles.clearText}>{t('clear')}</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.buttonRow}>
        <Pressable
          accessibilityRole="button"
          onPress={() => void planRouteTo(service)}
          style={styles.routeBtn}
        >
          <Text style={styles.routeBtnText}>{t('route')}</Text>
        </Pressable>
        {phone ? (
          <Pressable
            accessibilityRole="button"
            onPress={openPhone}
            style={styles.callBtn}
          >
            <Text style={styles.callBtnText}>{t('call')}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    padding: spacing.md,
    paddingBottom: 28,
    gap: 10,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: {
    flex: 1,
    color: colors.text,
    fontSize: font.title,
    fontWeight: '800',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  metaText: {
    flex: 1,
    color: colors.muted,
    fontSize: font.small,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  phoneText: {
    flex: 1,
    color: colors.accent,
    fontSize: font.body,
    fontWeight: '600',
  },
  mutedText: {
    flex: 1,
    color: colors.muted,
    fontSize: font.body,
  },
  websiteText: {
    flex: 1,
    color: colors.accent,
    fontSize: font.body,
  },
  routeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  clearText: {
    color: colors.danger,
    fontSize: font.small,
    fontWeight: '700',
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: spacing.xxs,
  },
  routeBtn: {
    flex: 1,
    height: 44,
    borderRadius: radius.lg,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  routeBtnText: {
    color: colors.white,
    fontSize: font.bodyLarge,
    fontWeight: '700',
  },
  callBtn: {
    flex: 1,
    height: 44,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  callBtnText: {
    color: colors.primary,
    fontSize: font.bodyLarge,
    fontWeight: '700',
  },
});

