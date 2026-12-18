import { MaterialIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { rehearse, rehearsals, type Rehearsal } from '../lib/meshRehearsal';

const choices = Object.keys(rehearsals) as Rehearsal[];
const ink = '#24211E';
const muted = '#5F574F';
const red = '#9F3033';
const border = '#E5DCD2';

export default function MeshDemoScreen() {
  const [scenario, setScenario] = useState<Rehearsal>('relay');
  const [frames, setFrames] = useState<ReturnType<typeof rehearse>>([]);
  const [step, setStep] = useState(0);
  const current = frames[step];
  const next = frames[step + 1];
  const running = Boolean(next);
  const setup = rehearsals[scenario];

  useEffect(() => {
    if (!current || !next) return;
    const timer = setTimeout(() => setStep(step + 1), next.at - current.at);
    return () => clearTimeout(timer);
  }, [current, next, step]);

  function select(value: Rehearsal) {
    setScenario(value);
    setFrames([]);
    setStep(0);
  }

  function run() {
    setStep(0);
    setFrames(rehearse(scenario));
  }

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => router.back()} style={styles.back}>
          <MaterialIcons name="arrow-back" size={24} color={ink} />
        </Pressable>
        <Text style={styles.headerText}>Mesh rehearsal</Text>
      </View>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <View style={styles.intro}>
          <Text accessibilityRole="header" style={styles.title}>Practice an offline SOS</Text>
          <Text style={styles.copy}>All phones and messages are simulated on this device. The rehearsal sends no real alerts or calls.</Text>
        </View>

        <View style={styles.section}>
          <Text accessibilityRole="header" style={styles.heading}>Scenario</Text>
          <View style={styles.choices}>
            {choices.map((choice) => (
              <Pressable
                key={choice}
                accessibilityRole="button"
                accessibilityState={{ selected: scenario === choice }}
                onPress={() => select(choice)}
                style={[styles.choice, scenario === choice && styles.activeChoice]}
              >
                <Text style={[styles.choiceText, scenario === choice && styles.selectedText]}>{rehearsals[choice].title}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.copy}>{setup.detail}</Text>
        </View>

        <View style={styles.section}>
          <Pressable accessibilityRole="button" onPress={running ? () => select(scenario) : run} style={styles.run}>
            <Text style={styles.runText}>{running ? 'Stop rehearsal' : current ? 'Replay rehearsal' : 'Start rehearsal'}</Text>
          </Pressable>
          {current && (
            <Text accessibilityLiveRegion="polite" style={styles.status}>
              {running ? current.detail : `Complete. ${current.received.length} of ${setup.phones.length - 1} simulated receivers got the SOS.`}
            </Text>
          )}
        </View>

        <View style={styles.section}>
          <Text accessibilityRole="header" style={styles.heading}>Simulated phones</Text>
          <View style={styles.board}>
            {setup.phones.map((phone) => {
              const receipt = current?.received.find((item) => item.phone === phone);
              const peers = current?.links.flatMap(([a, b]) => phone === a ? [b] : phone === b ? [a] : []) ?? [];
              return (
                <View key={phone} style={styles.phone}>
                  <View style={styles.phoneIcon}>
                    <MaterialIcons name="smartphone" size={20} color={receipt ? red : ink} />
                  </View>
                  <View style={styles.phoneText}>
                    <Text style={styles.phoneTitle}>Phone {phone}</Text>
                    <Text style={styles.copy}>
                      {phone === 'A' ? 'SOS sender' : receipt ? (receipt.hops > 0 ? 'SOS received via relay' : 'SOS received directly') : 'Waiting for SOS'}
                      {receipt && !receipt.hasLocation ? ' · No GPS fix' : ''}
                    </Text>
                    {current && <Text style={styles.link}>{peers.length ? 'Linked to ' + peers.join(' and ') : 'No active link'}</Text>}
                  </View>
                </View>
              );
            })}
          </View>
        </View>


        {current && (
          <View style={styles.section}>
            <Text accessibilityRole="header" style={styles.heading}>Practice log</Text>
            {frames.slice(0, step + 1).reverse().map((frame) => (
              <View key={frame.at} style={styles.event}>
                <Text style={styles.time}>{(frame.at / 1000).toFixed(1)} s</Text>
                <Text style={styles.eventText}>{frame.detail}</Text>
              </View>
            ))}
            <Text style={styles.copy}>The log uses scripted delays. Real discovery and delivery times vary.</Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#FCF8F2' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: border },
  back: { width: 48, height: 52, alignItems: 'center', justifyContent: 'center' },
  headerText: { color: ink, fontSize: 17, fontWeight: '700' },
  scroll: { flex: 1 },
  content: { width: '100%', maxWidth: 600, alignSelf: 'center', padding: 20, paddingBottom: 36, gap: 24 },
  intro: { gap: 10 },
  title: { fontSize: 34, fontWeight: '800', color: ink, letterSpacing: -1 },
  heading: { color: ink, fontSize: 20, fontWeight: '700' },
  copy: { color: muted, fontSize: 15, lineHeight: 22 },
  section: { gap: 10 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { minHeight: 46, justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12, borderWidth: 1, borderColor: border },
  activeChoice: { borderColor: red, backgroundColor: '#F8EAE5' },
  choiceText: { color: ink, fontWeight: '600', fontSize: 14 },
  selectedText: { color: red },
  board: { borderWidth: 1, borderColor: border, borderRadius: 16, paddingHorizontal: 14, backgroundColor: '#FFFFFF' },
  phone: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13 },
  phoneIcon: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F6EFE8', borderRadius: 12 },
  phoneText: { flex: 1 },
  phoneTitle: { fontSize: 16, fontWeight: '700', color: ink },
  link: { color: muted, fontSize: 13, lineHeight: 18 },
  run: { backgroundColor: red, minHeight: 54, padding: 14, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  runText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  status: { color: ink, fontSize: 15, lineHeight: 22, fontWeight: '700' },
  event: { flexDirection: 'row', alignItems: 'baseline', gap: 10, borderTopWidth: 1, borderTopColor: border, paddingTop: 8 },
  time: { width: 44, color: muted, fontSize: 13, fontVariant: ['tabular-nums'] },
  eventText: { flex: 1, color: ink, fontSize: 14, lineHeight: 20 },
});
