import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { SosAlert } from '../types';
import { t } from '../i18n';
import { colors, font, radius, spacing } from '../theme';

interface AlertOverlayProps {
  alert: SosAlert | null;
  onDismiss: () => void;
  onHelp: () => void;
}

export default function AlertOverlay({
  alert,
  onDismiss,
  onHelp,
}: AlertOverlayProps) {
  if (!alert) return null;

  const callRequest = alert.id.includes('-call-');
  const fix = alert.fix;
  const coords = fix
    ? `${fix.lat.toFixed(4)}, ${fix.lng.toFixed(4)}`
    : t('unknown');
  const battery = alert.evidence.batteryPct;
  const speed = fix?.speedMps;

  const details: string[] = [];
  if (battery != null) {
    details.push(`${t('battery')}: ${Math.round(battery)}%`);
  }
  if (speed != null) {
    details.push(`${t('speed')}: ${Math.round(speed * 3.6)} km/h`);
  }

  return (
    <View style={styles.overlay}>
      <View style={styles.card}>
        <Text style={styles.title}>{callRequest ? t('call_request_title') : t('sos_alert_title')}</Text>
        <Text style={styles.from}>{t('alert_from', { name: alert.fromName })}</Text>

        <View style={styles.reasonBadge}>
          <Text style={styles.reasonText}>{t(`reason_${alert.reason}`)}</Text>
        </View>

        <Text style={styles.coords}>{coords}</Text>
        {details.length > 0 ? (
          <Text style={styles.details}>{details.join('  ·  ')}</Text>
        ) : null}

        {alert.peersSeen.length > 0 && <Text style={styles.peers}>
          {t('alert_nearby_devices', { count: alert.peersSeen.length })}
        </Text>}

        {alert.viaRelay ? (
          <Text style={styles.relay}>{t('alert_via_relay')}</Text>
        ) : null}

        <View style={styles.actions}>
          <Pressable
            onPress={onDismiss}
            style={({ pressed }) => [
              styles.button,
              styles.dismissButton,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.dismissText}>{t('alert_dismiss')}</Text>
          </Pressable>
          {(callRequest || fix) && <Pressable
            onPress={onHelp}
            style={({ pressed }) => [
              styles.button,
              styles.helpButton,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.helpText}>{callRequest ? t('open_dialer') : t('open_map')}</Text>
          </Pressable>}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(60, 4, 6, 0.94)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
    zIndex: 100,
    elevation: 100,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 2,
    borderColor: colors.danger,
    padding: spacing.xl,
  },
  title: {
    color: colors.danger,
    fontSize: font.h1,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  from: {
    color: colors.text,
    fontSize: font.h2,
    fontWeight: '700',
    marginTop: spacing.sm,
  },
  reasonBadge: {
    alignSelf: 'flex-start',
    backgroundColor: colors.danger,
    borderRadius: radius.pill,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
    marginTop: spacing.md,
  },
  reasonText: {
    color: colors.text,
    fontSize: font.small,
    fontWeight: '700',
  },
  coords: {
    color: colors.text,
    fontSize: font.body,
    marginTop: spacing.md,
  },
  details: {
    color: colors.muted,
    fontSize: font.small,
    marginTop: spacing.xs,
  },
  peers: {
    color: colors.muted,
    fontSize: font.small,
    marginTop: spacing.sm,
  },
  relay: {
    color: colors.warn,
    fontSize: font.small,
    fontWeight: '600',
    marginTop: spacing.xs,
  },
  actions: {
    flexDirection: 'row',
    marginTop: spacing.xl,
  },
  button: {
    flex: 1,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismissButton: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: spacing.sm,
  },
  helpButton: {
    backgroundColor: colors.danger,
  },
  pressed: {
    opacity: 0.75,
  },
  dismissText: {
    color: colors.text,
    fontSize: font.h3,
    fontWeight: '600',
  },
  helpText: {
    color: colors.text,
    fontSize: font.h3,
    fontWeight: '800',
  },
});
