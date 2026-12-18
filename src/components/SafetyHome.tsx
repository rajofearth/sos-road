import { MaterialIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { t } from '../i18n';
import { et } from '../i18n/emergency';
import { startLocation } from '../lib/bootstrap';
import { freshFix, sendSos } from '../services/sos';
import { useSosSession } from '../services/sosSession';
import { useAppStore } from '../store/useAppStore';
import { colors } from '../theme';
import LiveSosPanel, { locationSummary } from './emergency/LiveSosPanel';
import SosButton from './SosButton';

interface Props {
  onContacts: () => void;
  onDevices: () => void;
  onMap: () => void;
}

export default function SafetyHome({ onContacts, onDevices, onMap }: Props) {
  const settings = useAppStore(s => s.settings);
  const busy = useAppStore(s => s.sosActive);
  const count = useAppStore(s => s.contacts.filter(c => c.isSos).length);
  const phones = useAppStore(s => s.peers.length);
  const running = useAppStore(s => s.status.nearbyRunning);
  const denied = useAppStore(s => s.status.location === 'denied');
  const latest = useAppStore(s => s.fix);
  const session = useSosSession(s => s.session);
  const [testArmed, setTestArmed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  // refresh the "updated … ago" line and drop a fix once it is too old to send
  useEffect(() => {
    if (!latest) return;
    const id = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(id);
  }, [latest]);
  const fix = freshFix(latest);
  const direct = settings.directSms === true;
  const digits = settings.sosNumber.replace(/\D/g, '') || '112';
  const call = () => void Linking.openURL('tel:' + digits).catch(() => Alert.alert(t('dial_failed'), digits));
  const callLabel = t('call') + ' ' + digits;

  const trigger = () => {
    const test = testArmed;
    setTestArmed(false);
    void sendSos('other', { test });
  };

  const share = async () => {
    const location = freshFix(useAppStore.getState().fix);
    if (!location) {
      if (denied) await Linking.openSettings();
      else await startLocation();
      return;
    }
    await Share.share({ message: 'https://maps.google.com/?q=' + location.lat + ',' + location.lng });
  };

  const hint = count
    ? et(direct ? 'hint_direct' : 'hint_tap', { count })
    : phones ? et('hint_peers') : et('hint_nobody');

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={s.page} showsVerticalScrollIndicator={false}>
        <View style={s.header}>
          <MaterialIcons name="health-and-safety" color={colors.primary} size={29} />
          <Text style={s.brand}>SOS Road</Text>
          {!session && (
            <Pressable accessibilityRole="button" style={s.practice} onPress={() => router.push('/meshtest')}>
              <MaterialIcons name="play-circle-outline" size={19} color={colors.text} />
              <Text style={s.small}>{t('practice')}</Text>
            </Pressable>
          )}
        </View>

        {session ? (
          <LiveSosPanel session={session} onContacts={onContacts} />
        ) : (
          <>
            <View style={s.hero}>
              <SosButton holdMs={settings.holdMs} disabled={busy} test={testArmed} onTrigger={trigger} />
              <Text style={s.explain}>{testArmed ? et('live_test_note') : hint}</Text>
            </View>
            <View style={s.actions}>
              <Pressable accessibilityRole="button" style={({ pressed }) => [s.call, pressed && { opacity: 0.8 }]} onPress={call}>
                <MaterialIcons name="call" size={23} color="white" />
                <Text style={s.callText}>{callLabel}</Text>
              </Pressable>
              <View style={s.group}>
                <Pressable accessibilityRole="button" style={s.row} onPress={fix ? onMap : () => void share()}>
                  <MaterialIcons name="my-location" size={21} color={colors.text} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.title}>{fix ? t('share_location') : t(denied ? 'enable_location' : 'find_my_location')}</Text>
                    {fix && <Text style={s.sub}>{locationSummary(fix, now)}</Text>}
                  </View>
                  <MaterialIcons name="chevron-right" size={21} color={colors.muted} />
                </Pressable>
                {fix && <Pressable accessibilityRole="button" accessibilityLabel={t('share_current_location')} style={s.share} onPress={() => void share().catch(() => Alert.alert(t('no_fix')))}>
                  <MaterialIcons name="share" color={colors.text} size={21} />
                </Pressable>}
              </View>
              <View style={s.links}>
                <Pressable accessibilityRole="button" style={s.link} onPress={onContacts}>
                  <MaterialIcons name="people-outline" size={20} color={colors.muted} />
                  <Text style={s.small}>{count ? t('contact_count', { count }) : t('add_contact_home')}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" style={s.link} onPress={onDevices}>
                  <MaterialIcons name="wifi-tethering" size={19} color={colors.muted} />
                  <Text style={s.small}>{running ? t('connected_count', { count: phones }) : t('nearby_off')}</Text>
                </Pressable>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: testArmed }}
                style={s.test}
                onPress={() => setTestArmed(v => !v)}
              >
                <Text style={s.testText}>
                  {testArmed ? et('test_cancel') : `${et('test_arm')} · ${et('test_arm_desc')}`}
                </Text>
              </Pressable>
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  page: { flexGrow: 1, paddingHorizontal: 22, paddingTop: 10, paddingBottom: 12, maxWidth: 520, alignSelf: 'center', width: '100%' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 44 },
  brand: { flex: 1, fontSize: 22, letterSpacing: -0.8, fontWeight: '800', color: colors.text },
  practice: { minHeight: 44, paddingHorizontal: 12, borderRadius: 24, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.surfaceAlt },
  hero: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: 24, gap: 9 },
  explain: { textAlign: 'center', maxWidth: 315, fontSize: 15, lineHeight: 21, color: colors.muted },
  actions: { gap: 12 },
  call: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, minHeight: 60, borderRadius: 18, backgroundColor: colors.text },
  callText: { fontSize: 19, fontWeight: '700', color: 'white' },
  group: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'white', borderWidth: 1, borderColor: colors.borderLight, borderRadius: 18 },
  row: { flex: 1, flexDirection: 'row', alignItems: 'center', padding: 16, gap: 12, minHeight: 68 },
  title: { fontWeight: '700', color: colors.text, fontSize: 16 },
  sub: { fontSize: 13, marginTop: 3, color: colors.muted },
  share: { width: 60, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderLeftWidth: 1, borderColor: colors.borderLight },
  links: { flexDirection: 'row', alignItems: 'center' },
  link: { flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  small: { flexShrink: 1, fontSize: 14, fontWeight: '600', color: colors.text },
  test: { minHeight: 40, alignItems: 'center', justifyContent: 'center' },
  testText: { fontSize: 13, fontWeight: '600', color: colors.muted },
});
