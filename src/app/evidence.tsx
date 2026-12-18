// Saved incidents: review, share (only when the user taps Share) and delete.
import { MaterialIcons } from '@expo/vector-icons';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Image, Linking, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { clock, et } from '../i18n/emergency';
import {
  deleteIncident,
  fileUri,
  incidentSummary,
  listIncidents,
  mapLink,
  type Incident,
} from '../services/evidence';
import { useSosSession } from '../services/sosSession';
import { colors } from '../theme';

export default function EvidenceScreen() {
  const [items, setItems] = useState<Incident[]>([]);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const player = useAudioPlayer(null);
  const status = useAudioPlayerStatus(player);
  const liveId = useSosSession(s => s.session?.id ?? null);

  const load = useCallback(() => {
    try {
      setItems(listIncidents());
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    load();
    return () => player.pause();
  }, [load, player]));

  const play = (incident: Incident, file: string) => {
    const key = incident.id + '/' + file;
    if (playing === key && status.playing) {
      player.pause();
      return;
    }
    if (playing !== key) {
      player.replace({ uri: fileUri(incident.id, file) });
      setPlaying(key);
    }
    player.play();
  };

  const remove = (incident: Incident) => {
    Alert.alert(et('arc_delete_title'), et('arc_delete_body'), [
      { text: et('arc_cancel'), style: 'cancel' },
      {
        text: et('arc_delete'), style: 'destructive', onPress: () => {
          if (playing?.startsWith(incident.id + '/')) { player.pause(); setPlaying(null); }
          try { deleteIncident(incident.id); } catch { /* reload shows what is left */ }
          load();
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={s.root} edges={['top', 'bottom']}>
      <View style={s.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} style={s.back} onPress={() => router.back()}>
          <MaterialIcons name="arrow-back" size={24} color={colors.text} />
        </Pressable>
        <Text style={s.title}>{et('arc_title')}</Text>
      </View>
      <ScrollView contentContainerStyle={s.page}>
        <Text style={s.note}>{et('arc_private')}</Text>
        {error && <Text style={s.err}>{et('arc_load_error')}</Text>}
        {!error && items.length === 0 && <Text style={s.empty}>{et('arc_empty')}</Text>}
        {items.map(incident => {
          const expanded = open === incident.id;
          const audioMs = incident.audio.reduce((n, a) => n + a.durationMs, 0);
          const live = incident.id === liveId;
          return (
            <View key={incident.id} style={s.card}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                style={s.cardHead}
                onPress={() => setOpen(expanded ? null : incident.id)}
              >
                <View style={{ flex: 1, gap: 3 }}>
                  <View style={s.titleRow}>
                    <Text style={s.when}>{new Date(incident.startedAt).toLocaleString()}</Text>
                    {incident.test && <Text style={s.tag}>{et('arc_test_tag')}</Text>}
                  </View>
                  <Text style={s.meta}>
                    {[
                      et('arc_photos', { count: incident.photos.length }),
                      audioMs ? et('arc_audio', { time: clock(audioMs) }) : et('arc_no_audio'),
                      incident.batteryPct != null ? et('arc_battery', { pct: incident.batteryPct }) : null,
                    ].filter(Boolean).join(' · ')}
                  </Text>
                  <Text style={s.meta}>
                    {incident.fix
                      ? incident.fix.accuracyM != null ? et('arc_loc', { m: Math.round(incident.fix.accuracyM) }) : et('arc_loc_plain')
                      : et('arc_no_loc')}
                  </Text>
                </View>
                <MaterialIcons name={expanded ? 'expand-less' : 'expand-more'} size={24} color={colors.muted} />
              </Pressable>

              {expanded && (
                <View style={s.body}>
                  {incident.photos.length > 0 && (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.photos}>
                      {incident.photos.map(p => (
                        <View key={p.file} style={{ gap: 4 }}>
                          <Image source={{ uri: fileUri(incident.id, p.file) }} style={s.photo} />
                          <Text style={s.small}>
                            {new Date(p.at).toLocaleTimeString()}{p.batteryPct != null ? ` · ${p.batteryPct}%` : ''}
                          </Text>
                        </View>
                      ))}
                    </ScrollView>
                  )}
                  {incident.audio.map(a => {
                    const key = incident.id + '/' + a.file;
                    const isOn = playing === key && status.playing;
                    return (
                      <Pressable key={a.file} accessibilityRole="button" style={s.btn} onPress={() => play(incident, a.file)}>
                        <MaterialIcons name={isOn ? 'pause' : 'play-arrow'} size={20} color={colors.text} />
                        <Text style={s.btnText}>{isOn ? et('arc_pause') : et('arc_play')} · {clock(a.durationMs)}</Text>
                      </Pressable>
                    );
                  })}
                  {incident.errors.length > 0 && <Text style={s.err}>{et('arc_errors', { list: incident.errors.join(' ') })}</Text>}
                  <View style={s.row}>
                    {incident.fix && (
                      <Pressable accessibilityRole="button" style={s.btn} onPress={() => void Linking.openURL(mapLink(incident.fix!))}>
                        <MaterialIcons name="map" size={19} color={colors.text} />
                        <Text style={s.btnText}>{et('arc_open_map')}</Text>
                      </Pressable>
                    )}
                    <Pressable
                      accessibilityRole="button"
                      style={s.btn}
                      onPress={() => void Share.share({ message: incidentSummary(incident) }).catch(() => undefined)}
                    >
                      <MaterialIcons name="share" size={19} color={colors.text} />
                      <Text style={s.btnText}>{et('arc_share')}</Text>
                    </Pressable>
                    {!live && (
                      <Pressable accessibilityRole="button" style={s.btn} onPress={() => remove(incident)}>
                        <MaterialIcons name="delete-outline" size={19} color={colors.danger} />
                        <Text style={[s.btnText, { color: colors.danger }]}>{et('arc_delete')}</Text>
                      </Pressable>
                    )}
                  </View>
                  <Text style={s.small}>{et('arc_share_files_note')}</Text>
                </View>
              )}
            </View>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, minHeight: 56 },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 22, fontWeight: '800', color: colors.text },
  page: { padding: 16, gap: 12, maxWidth: 560, width: '100%', alignSelf: 'center' },
  note: { fontSize: 14, lineHeight: 19, color: colors.muted },
  empty: { fontSize: 15, lineHeight: 21, color: colors.text, paddingVertical: 24, textAlign: 'center' },
  err: { fontSize: 13, lineHeight: 18, color: colors.danger },
  card: { backgroundColor: colors.white, borderRadius: 18, borderWidth: 1, borderColor: colors.borderLight },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 16 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  when: { fontSize: 16, fontWeight: '700', color: colors.text },
  tag: {
    fontSize: 12, fontWeight: '700', color: colors.text, backgroundColor: colors.surfaceHigh,
    paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, overflow: 'hidden',
  },
  meta: { fontSize: 13, color: colors.muted },
  body: { paddingHorizontal: 16, paddingBottom: 16, gap: 10 },
  photos: { gap: 8 },
  photo: { width: 120, height: 160, borderRadius: 12, backgroundColor: colors.surfaceAlt },
  small: { fontSize: 12, color: colors.muted },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  btn: {
    flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 14,
    borderRadius: 22, backgroundColor: colors.surfaceAlt, alignSelf: 'flex-start',
  },
  btnText: { fontSize: 14, fontWeight: '700', color: colors.text },
});
