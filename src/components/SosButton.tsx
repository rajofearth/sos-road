import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { t } from '../i18n';
import { et } from '../i18n/emergency';
import { colors, font, spacing } from '../theme';

export interface SosButtonProps {
  holdMs: number;
  onTrigger: () => void;
  disabled?: boolean;
  active?: boolean;
  /** Test run: dark button, TEST label, same hold. */
  test?: boolean;
}

const SIZE = 232;
const BUTTON = 192;
const TICKS = 40;
const TICK_RADIUS = SIZE / 2 - 9;

type Phase = 'idle' | 'holding' | 'fired' | 'cancelled';

export default function SosButton({ holdMs, onTrigger, disabled, active, test }: SosButtonProps) {
  const [progress] = useState(() => new Animated.Value(0));
  const [press] = useState(() => new Animated.Value(0));
  const startRef = useRef(0);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const cancelRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firedRef = useRef(false);
  const holdingRef = useRef(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [left, setLeft] = useState(0);

  const duration = Math.max(500, holdMs > 0 ? holdMs : 5000);
  const seconds = Math.ceil(duration / 1000);
  const blocked = disabled === true || active === true;

  const stopTicker = useCallback(() => {
    if (tickRef.current) clearInterval(tickRef.current);
    tickRef.current = null;
  }, []);

  const fire = useCallback(() => {
    if (firedRef.current || !holdingRef.current) return;
    firedRef.current = true;
    stopTicker();
    setPhase('fired');
    // a firm "it is going" pulse, not a success chime: nothing is confirmed yet
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => undefined);
    onTrigger();
  }, [onTrigger, stopTicker]);

  const handlePressIn = useCallback(() => {
    if (blocked) return;
    if (cancelRef.current) clearTimeout(cancelRef.current);
    firedRef.current = false;
    holdingRef.current = true;
    startRef.current = Date.now();
    setPhase('holding');
    setLeft(seconds);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    Animated.spring(press, { toValue: 1, useNativeDriver: true, speed: 40, bounciness: 0 }).start();
    progress.stopAnimation();
    progress.setValue(0);
    Animated.timing(progress, { toValue: 1, duration, easing: Easing.linear, useNativeDriver: true })
      .start(({ finished }) => { if (finished) fire(); });
    stopTicker();
    let shown = seconds;
    tickRef.current = setInterval(() => {
      const elapsed = Date.now() - startRef.current;
      const remaining = Math.max(0, Math.ceil((duration - elapsed) / 1000));
      if (remaining !== shown && remaining > 0) {
        shown = remaining;
        setLeft(remaining);
        // gets firmer as the send gets closer
        Haptics.impactAsync(remaining <= 1 ? Haptics.ImpactFeedbackStyle.Heavy : Haptics.ImpactFeedbackStyle.Medium)
          .catch(() => undefined);
      }
      // backstop in case the animation callback is dropped
      if (elapsed >= duration + 80) fire();
    }, 50);
  }, [blocked, duration, fire, press, progress, seconds, stopTicker]);

  const handlePressOut = useCallback(() => {
    if (!holdingRef.current) return;
    holdingRef.current = false;
    stopTicker();
    progress.stopAnimation();
    Animated.spring(press, { toValue: 0, useNativeDriver: true, speed: 30, bounciness: 4 }).start();
    if (firedRef.current) {
      setPhase('idle');
      return;
    }
    Haptics.selectionAsync().catch(() => undefined);
    Animated.timing(progress, { toValue: 0, duration: 220, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
    setPhase('cancelled');
    cancelRef.current = setTimeout(() => setPhase('idle'), 1800);
  }, [press, progress, stopTicker]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => { if (state !== 'active') handlePressOut(); });
    const blur = AppState.addEventListener('blur', handlePressOut);
    return () => { sub.remove(); blur.remove(); };
  }, [handlePressOut]);

  useEffect(() => () => {
    stopTicker();
    if (cancelRef.current) clearTimeout(cancelRef.current);
    progress.stopAnimation();
  }, [progress, stopTicker]);

  const scale = press.interpolate({ inputRange: [0, 1], outputRange: [1, 0.95] });
  const fillScale = progress.interpolate({ inputRange: [0, 1], outputRange: [0.001, 1] });
  const tone = test ? colors.text : colors.danger;

  const label =
    phase === 'holding' ? et('hold_keep', { n: left }) :
    phase === 'cancelled' ? et('hold_cancelled') :
    phase === 'fired' || active ? t('sos_sending') :
    test ? et('test_hold') : t('hold_seconds', { n: duration / 1000 });

  return (
    <View style={styles.wrap}>
      <View style={[styles.ring, { backgroundColor: test ? colors.surfaceHigh : colors.primaryContainer }]}>
        {Array.from({ length: TICKS }, (_, i) => {
          const at = (i + 1) / TICKS;
          const opacity = progress.interpolate({
            inputRange: [0, Math.max(0, at - 0.02), at, 1],
            outputRange: [0.16, 0.16, 1, 1],
          });
          const angle = (360 / TICKS) * i;
          return (
            <Animated.View
              key={i}
              pointerEvents="none"
              style={[styles.tick, {
                backgroundColor: tone,
                opacity,
                transform: [{ rotate: `${angle}deg` }, { translateY: -TICK_RADIUS }],
              }]}
            />
          );
        })}
        <Animated.View style={{ transform: [{ scale }] }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={test ? et('test_hold') : t('hold_to_send')}
            accessibilityHint={et('hold_hint_a11y')}
            accessibilityState={{ disabled: blocked, busy: phase === 'fired' || active === true }}
            disabled={blocked}
            onPressIn={handlePressIn}
            onPressOut={handlePressOut}
            style={[styles.button, { backgroundColor: tone }, disabled && styles.buttonDisabled]}
          >
            <Animated.View
              pointerEvents="none"
              style={[styles.fill, { backgroundColor: test ? '#000' : colors.dangerPressed, transform: [{ scale: fillScale }] }]}
            />
            <Text style={styles.buttonText}>{test ? et('test_label') : 'SOS'}</Text>
            {phase === 'holding' && <Text style={styles.count}>{left}</Text>}
          </Pressable>
        </Animated.View>
      </View>
      <Text
        accessibilityLiveRegion="polite"
        style={[styles.label, phase === 'cancelled' && { color: colors.muted }]}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', justifyContent: 'center', gap: spacing.lg },
  ring: {
    width: SIZE, height: SIZE, borderRadius: SIZE / 2,
    alignItems: 'center', justifyContent: 'center',
  },
  tick: {
    position: 'absolute', top: SIZE / 2 - 6, left: SIZE / 2 - 2,
    width: 4, height: 12, borderRadius: 2,
  },
  button: {
    width: BUTTON, height: BUTTON, borderRadius: BUTTON / 2,
    alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
  },
  fill: { position: 'absolute', width: BUTTON, height: BUTTON, borderRadius: BUTTON / 2 },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: colors.white, fontSize: 50, fontWeight: '800', letterSpacing: 3 },
  count: { color: colors.white, fontSize: 20, fontWeight: '700', marginTop: -2, fontVariant: ['tabular-nums'] },
  label: { color: colors.text, fontSize: font.h3 - 3, fontWeight: '600', textAlign: 'center', minHeight: 26 },
});
