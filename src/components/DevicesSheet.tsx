import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { measureLink } from '../services/mesh';
import type { PeerDevice } from '../types';
import { t } from '../i18n';
import { colors, font, radius, spacing } from '../theme';

interface DevicesSheetProps {
  visible: boolean;
  peers: PeerDevice[];
  onClose: () => void;
  onRequestCall: (peer: PeerDevice) => void;
  onAskHelp: (peer: PeerDevice) => void;
  selfName: string;
  nearbyAvailable: boolean;
}

function relativeTime(ts: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (seconds < 5) return 'now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return `${seconds}s`;
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

function fixLine(peer: PeerDevice): string | null {
  const fix = peer.lastFix;
  if (!fix) return null;
  const parts = [`${fix.lat.toFixed(4)}, ${fix.lng.toFixed(4)}`];
  if (fix.speedMps != null) {
    parts.push(`${Math.round(fix.speedMps * 3.6)} km/h`);
  }
  if (fix.accuracyM != null) {
    parts.push(`±${Math.round(fix.accuracyM)} m`);
  }
  return parts.join('  ·  ');
}

export default function DevicesSheet({
  visible,
  peers,
  onClose,
  onRequestCall,
  onAskHelp,
  selfName,
  nearbyAvailable,
}: DevicesSheetProps) {
  const count = peers.length;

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
          <View style={styles.headerRow}>
            <View style={styles.headerText}>
              <Text style={styles.title}>{t('devices_title')}</Text>
              <Text style={styles.subtitle}>
                {t('devices_nearby', { count })}
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeButton}>
              <Text style={styles.closeText}>{t('cancel')}</Text>
            </Pressable>
          </View>

          <Text style={styles.selfLine}>{selfName}</Text>

          {!nearbyAvailable ? (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>{t('device_none')}</Text>
              <Text style={styles.emptyNote}>{t('perm_nearby')}</Text>
            </View>
          ) : count === 0 ? (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>{t('device_none')}</Text>
            </View>
          ) : (
            <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
              {peers.map((peer) => {
                const line = fixLine(peer);
                return (
                  <View key={peer.endpointId} style={styles.row}>
                    <View style={styles.rowTop}>
                      <Text style={styles.peerName} numberOfLines={1}>
                        {peer.name}
                      </Text>
                      <Text style={styles.peerSeen}>
                        {t('device_last_seen', {
                          when: relativeTime(peer.lastSeen),
                        })}
                      </Text>
                    </View>
                    {line ? <Text style={styles.peerMeta}>{line}</Text> : null}
                    <Pressable accessibilityRole="button" onPress={() => measureLink(peer.endpointId)}
                      style={{ paddingVertical: 14 }}>
                      <Text style={{ color: colors.text, fontWeight: '600' }}>
                        {peer.roundTripMs == null ? t('measuring') : peer.roundTripMs < 0 ? t('ping_retry') :
                          t('round_trip', { ms: peer.roundTripMs })}
                      </Text>
                    </Pressable>
                    <View style={styles.actions}>
                      <Pressable
                        style={({ pressed }) => [
                          styles.actionButton,
                          styles.callButton,
                          pressed && styles.actionPressed,
                        ]}
                        onPress={() => onRequestCall(peer)}
                      >
                        <Text style={styles.callText}>
                          {t('request_call')}
                        </Text>
                      </Pressable>
                      <Pressable
                        style={({ pressed }) => [
                          styles.actionButton,
                          styles.helpButton,
                          pressed && styles.actionPressed,
                        ]}
                        onPress={() => onAskHelp(peer)}
                      >
                        <Text style={styles.helpText}>{t('ask_help_direct')}</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </ScrollView>
          )}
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
    maxHeight: '80%',
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.border,
    marginBottom: spacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  headerText: {
    flex: 1,
  },
  title: {
    color: colors.text,
    fontSize: font.h2,
    fontWeight: '700',
  },
  subtitle: {
    color: colors.muted,
    fontSize: font.small,
    marginTop: spacing.xs,
  },
  closeButton: {
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
  },
  closeText: {
    color: colors.accent,
    fontSize: font.body,
  },
  selfLine: {
    color: colors.muted,
    fontSize: font.tiny,
    marginBottom: spacing.md,
  },
  list: {
    marginTop: spacing.xs,
  },
  row: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  peerName: {
    color: colors.text,
    fontSize: font.h3,
    fontWeight: '600',
    flexShrink: 1,
    marginRight: spacing.sm,
  },
  peerSeen: {
    color: colors.muted,
    fontSize: font.tiny,
  },
  peerMeta: {
    color: colors.muted,
    fontSize: font.small,
    marginTop: spacing.xs,
  },
  actions: {
    flexDirection: 'row',
    marginTop: spacing.md,
  },
  actionButton: {
    flex: 1,
    paddingVertical: spacing.sm,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  callButton: {
    backgroundColor: colors.text,
    marginRight: spacing.sm,
  },
  helpButton: {
    backgroundColor: colors.danger,
  },
  actionPressed: {
    opacity: 0.75,
  },
  callText: {
    color: colors.white,
    fontSize: font.small,
    fontWeight: '600',
  },
  helpText: {
    color: colors.white,
    fontSize: font.small,
    fontWeight: '700',
  },
  empty: {
    paddingVertical: spacing.xxl,
    alignItems: 'center',
  },
  emptyTitle: {
    color: colors.text,
    fontSize: font.body,
    textAlign: 'center',
  },
  emptyNote: {
    color: colors.muted,
    fontSize: font.small,
    textAlign: 'center',
    marginTop: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
});
