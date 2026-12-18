// The in-app SOS screen. Every row shows only what its channel reported.
// Nothing here opens another app unless the user taps a button for it.
import { MaterialIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Linking, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { t } from '../../i18n';
import { ago, clock, et } from '../../i18n/emergency';
import { startLocation } from '../../lib/bootstrap';
import { finishIncident } from '../../services/evidence';
import { endSos, freshFix, openSosComposer, resendNearby } from '../../services/sos';
import {
  summarizeTexts,
  useSosSession,
  type Recipient,
  type SosSession,
} from '../../services/sosSession';
import { useAppStore } from '../../store/useAppStore';
import { colors } from '../../theme';
import { finishEvidence, startEvidence } from '../../services/evidenceSession';
import EvidenceCapture from './EvidenceCapture';

type Tone = 'busy' | 'good' | 'warn' | 'idle';

interface Props {
  session: SosSession;
  onContacts: () => void;
}

function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

const RCPT_KEY = {
  waiting: 'rcpt_waiting', sending: 'rcpt_sending', sent: 'rcpt_sent',
  delivered: 'rcpt_delivered', failed: 'rcpt_failed', unknown: 'rcpt_unknown',
} as const;

function radioLine(session: SosSession): { text: string; tone: Tone } {
  const r = session.radio;
  switch (r.state) {
    case 'sending': return { text: et('radio_sending'), tone: 'busy' };
    case 'sent': return { text: et('radio_sent', { count: r.count }), tone: 'good' };
    case 'none': return { text: et('radio_none'), tone: 'warn' };
    case 'off': return { text: et('radio_off'), tone: 'idle' };
    case 'failed': return { text: et('radio_failed'), tone: 'warn' };
    case 'test': return { text: et('radio_test', { count: r.peersInRange }), tone: 'idle' };
  }
}

function textsLine(session: SosSession): { text: string; tone: Tone; needsTap: boolean } {
  const sum = summarizeTexts(session.texts);
  switch (sum.kind) {
    case 'none': return { text: et('texts_none'), tone: 'warn', needsTap: false };
    case 'test': return { text: et('texts_test', { count: sum.count }), tone: 'idle', needsTap: false };
    case 'tap':
      return session.test
        ? { text: et('texts_test_tap'), tone: 'idle', needsTap: false }
        : { text: et('texts_tap'), tone: 'warn', needsTap: true };
    case 'composer':
      if (sum.result === 'sent') return { text: et('texts_sent_composer', { count: sum.count }), tone: 'good', needsTap: false };
      if (sum.result === 'opened') return { text: et('texts_opened', { count: sum.count }), tone: 'idle', needsTap: false };
      if (sum.result === 'cancelled') return { text: et('texts_cancelled'), tone: 'warn', needsTap: true };
      return { text: et('texts_unavailable'), tone: 'warn', needsTap: false };
    case 'direct-blocked': {
      const key = sum.why === 'denied' ? 'texts_direct_denied' : sum.why === 'unsupported' ? 'texts_direct_unsupported' : 'texts_direct_error';
      return { text: et(key), tone: 'warn', needsTap: true };
    }
    case 'direct': {
      const c = sum.counts;
      const busy = c.waiting + c.sending > 0;
      const anyFail = c.failed + c.unknown > 0;
      return {
        text: et('texts_direct', { count: sum.count }),
        tone: busy ? 'busy' : anyFail ? 'warn' : 'good',
        needsTap: !busy && c.failed > 0,
      };
    }
  }
}

export default function LiveSosPanel({ session, onContacts }: Props) {
  const now = useNow(1000);
  const latest = useAppStore(s => s.fix);
  const sosNumber = useAppStore(s => s.settings.sosNumber);
  const [closing, setClosing] = useState(false);
  const fix = freshFix(latest);
  const ev = session.evidence;
  const digits = sosNumber.replace(/\D/g, '') || '112';

  // try for a location if the SOS went out without one
  useEffect(() => {
    if (!session.fixAtSend) void startLocation();
  }, [session.fixAtSend]);

  // idempotent: a remount after a tab switch keeps the same recording going
  useEffect(() => {
    const live = useSosSession.getState().session;
    if (live && live.id === session.id && live.evidence.enabled) startEvidence(live);
  }, [session.id]);

  const radio = radioLine(session);
  const texts = textsLine(session);
  const lateFix = !session.fixAtSend && fix !== null;
  const capturing = ev.audioStartedAt !== null || ev.cameraOn;

  const call = () => void Linking.openURL('tel:' + digits).catch(() => Alert.alert(t('dial_failed'), digits));
  const shareLocation = () => {
    const where = fix ?? session.fixAtSend;
    if (!where) { void startLocation(); return; }
    void Share.share({ message: 'https://maps.google.com/?q=' + where.lat + ',' + where.lng }).catch(() => undefined);
  };
  const close = async () => {
    if (closing) return;
    setClosing(true);
    try {
      await finishEvidence(session.id);
      const s = useSosSession.getState().session;
      if (s?.evidence.incidentId) {
        try {
          finishIncident(s.evidence.incidentId, [radioLine(s).text, textsLine(s).text,
            ...s.texts.recipients.map(r => `${r.name}: ${et(RCPT_KEY[r.state])}`)]);
        } catch { /* the files already on disk are kept */ }
      }
    } finally {
      endSos();
    }
  };

  const evidenceLine = (): { text: string; tone: Tone } => {
    if (!ev.enabled) return { text: et('ev_off'), tone: 'idle' };
    if (capturing) {
      const audioMs = ev.audioStartedAt !== null ? now - ev.audioStartedAt : ev.audioMs;
      return { text: et('ev_recording', { time: clock(audioMs), photos: ev.photos }), tone: 'busy' };
    }
    if (ev.state === 'starting') return { text: et('ev_starting'), tone: 'busy' };
    if (ev.photos || ev.audioMs) {
      return {
        text: ev.audioMs ? et('ev_saved', { photos: ev.photos, time: clock(ev.audioMs) }) : et('ev_saved_photos', { photos: ev.photos }),
        tone: 'good',
      };
    }
    return { text: et('ev_nothing'), tone: 'warn' };
  };
  const evLine = evidenceLine();

  return (
    <View style={s.wrap}>
      <View style={[s.head, session.test && s.headTest]}>
        <View style={s.headRow}>
          <View style={[s.beacon, session.test && { backgroundColor: colors.white }]} />
          <Text style={s.headTitle}>{session.test ? et('live_test_title') : et('live_title')}</Text>
          <Text style={s.headClock}>{clock(now - session.startedAt)}</Text>
        </View>
        {session.test && <Text style={s.headNote}>{et('live_test_note')}</Text>}
      </View>

      <Pressable
        accessibilityRole="button"
        disabled={session.test}
        onPress={call}
        style={({ pressed }) => [s.call, session.test && s.callOff, pressed && { opacity: 0.85 }]}
      >
        <MaterialIcons name="call" size={23} color="white" />
        <Text style={s.callText}>{session.test ? et('call_test') : t('call') + ' ' + digits}</Text>
      </Pressable>

      <View style={s.card}>
        <Row icon="wifi-tethering" title={et('radio_title')} line={radio}
          action={!session.test && (radio.tone === 'warn' || lateFix) && session.radio.state !== 'off'
            ? { label: et('radio_resend'), onPress: () => void resendNearby() } : undefined} />
        <Divider />
        <Row icon="sms" title={et('texts_title')} line={texts}
          action={session.texts.mode === 'none'
            ? { label: et('texts_add'), onPress: onContacts }
            : { label: et('texts_button'), onPress: () => void openSosComposer(), strong: texts.needsTap }}>
          {session.texts.mode === 'direct' && session.texts.direct === 'started' && (
            <View style={s.rcpts}>
              {session.texts.recipients.map(r => <RecipientRow key={r.number} r={r} />)}
            </View>
          )}
        </Row>
        <Divider />
        <Row icon="my-location" title={et('loc_title')}
          line={lateFix
            ? { text: et('loc_late'), tone: 'warn' }
            : session.fixAtSend
              ? { text: session.fixAtSend.accuracyM != null ? et('loc_included', { m: Math.round(session.fixAtSend.accuracyM) }) : et('loc_included_plain'), tone: 'good' }
              : { text: et('loc_missing'), tone: 'warn' }}
          action={fix || session.fixAtSend ? { label: et('loc_share'), onPress: shareLocation } : undefined} />
        <Divider />
        <Row icon={capturing ? 'fiber-manual-record' : 'photo-camera'} title={et('ev_title')} line={evLine}
          iconColor={capturing ? colors.danger : undefined}
          side={ev.cameraOn ? <EvidenceCapture sessionId={session.id} /> : null}
          action={capturing
            ? { label: et('ev_stop'), onPress: () => void finishEvidence(session.id) }
            : { label: et('ev_photo'), onPress: () => router.push({ pathname: '/camera', params: { incident: session.id } }) }}>
          {ev.errors.length > 0 && <Text style={s.err}>{ev.errors.join(' ')}</Text>}
          {ev.enabled && <Text style={s.fine}>{et('ev_private')}</Text>}
          {ev.incidentId && !capturing && (
            <Pressable accessibilityRole="link" hitSlop={8} onPress={() => router.push('/evidence')}>
              <Text style={s.link}>{et('ev_review')}</Text>
            </Pressable>
          )}
        </Row>
      </View>

      <Pressable accessibilityRole="button" onPress={() => void close()} disabled={closing} style={s.close}>
        <Text style={s.closeText}>{capturing ? et('live_close_capture') : et('live_close')}</Text>
      </Pressable>
    </View>
  );
}

function Divider() {
  return <View style={s.divider} />;
}

const TONE_COLOR: Record<Tone, string> = {
  busy: colors.text, good: colors.ok, warn: colors.danger, idle: colors.muted,
};

function Row(props: {
  icon: keyof typeof MaterialIcons.glyphMap;
  iconColor?: string;
  title: string;
  line: { text: string; tone: Tone };
  action?: { label: string; onPress: () => void; strong?: boolean };
  side?: ReactNode;
  children?: ReactNode;
}) {
  const { icon, iconColor, title, line, action, side, children } = props;
  return (
    <View style={s.row}>
      <MaterialIcons name={icon} size={21} color={iconColor ?? colors.text} style={{ marginTop: 1 }} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={s.rowTitle}>{title}</Text>
        <Text accessibilityLiveRegion="polite" style={[s.rowLine, { color: TONE_COLOR[line.tone] }]}>{line.text}</Text>
        {children}
        {action && (
          <Pressable
            accessibilityRole="button"
            onPress={action.onPress}
            style={({ pressed }) => [s.action, action.strong && s.actionStrong, pressed && { opacity: 0.8 }]}
          >
            <Text style={[s.actionText, action.strong && { color: colors.white }]}>{action.label}</Text>
          </Pressable>
        )}
      </View>
      {side}
    </View>
  );
}

function RecipientRow({ r }: { r: Recipient }) {
  const tone: Tone = r.state === 'delivered' || r.state === 'sent' ? 'good'
    : r.state === 'failed' || r.state === 'unknown' ? 'warn' : 'busy';
  return (
    <View style={s.rcpt}>
      <Text style={s.rcptName} numberOfLines={1}>{r.name}</Text>
      <Text style={[s.rcptState, { color: TONE_COLOR[tone] }]}>{et(RCPT_KEY[r.state])}</Text>
    </View>
  );
}

export function locationSummary(fix: { accuracyM?: number; timestamp: number } | null, now: number): string | null {
  if (!fix) return null;
  const parts = [fix.accuracyM != null ? et('location_ready_acc', { m: Math.round(fix.accuracyM) }) : et('location_ready')];
  if (now - fix.timestamp > 15_000) parts.push(et('location_age', { age: ago(now - fix.timestamp) }));
  return parts.join(' · ');
}

const s = StyleSheet.create({
  wrap: { gap: 12, paddingVertical: 8 },
  head: { backgroundColor: colors.danger, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 14, gap: 6 },
  headTest: { backgroundColor: colors.text },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  beacon: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.white },
  headTitle: { flex: 1, color: colors.white, fontSize: 20, fontWeight: '800' },
  headClock: { color: colors.white, fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] },
  headNote: { color: colors.white, fontSize: 14, lineHeight: 19 },
  call: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
    minHeight: 60, borderRadius: 18, backgroundColor: colors.text,
  },
  callOff: { backgroundColor: colors.border },
  callText: { fontSize: 19, fontWeight: '700', color: 'white' },
  card: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.borderLight, borderRadius: 18 },
  divider: { height: 1, backgroundColor: colors.borderLight, marginLeft: 49 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, padding: 16 },
  rowTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  rowLine: { fontSize: 14, lineHeight: 19 },
  action: {
    alignSelf: 'flex-start', marginTop: 6, minHeight: 40, paddingHorizontal: 14, borderRadius: 20,
    justifyContent: 'center', backgroundColor: colors.surfaceAlt,
  },
  actionStrong: { backgroundColor: colors.danger },
  actionText: { fontSize: 14, fontWeight: '700', color: colors.text },
  rcpts: { gap: 4, marginTop: 4 },
  rcpt: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rcptName: { flex: 1, fontSize: 14, color: colors.text },
  rcptState: { fontSize: 13, fontWeight: '700' },
  err: { fontSize: 13, lineHeight: 18, color: colors.danger },
  fine: { fontSize: 12, color: colors.muted },
  link: { fontSize: 14, fontWeight: '700', color: colors.text, textDecorationLine: 'underline', marginTop: 2 },
  close: { minHeight: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 18, borderWidth: 1, borderColor: colors.borderLight },
  closeText: { fontSize: 16, fontWeight: '700', color: colors.text },
});
