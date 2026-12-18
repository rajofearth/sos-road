import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState,
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { t } from '../i18n';
import { colors, font, spacing } from '../theme';

export interface SosButtonProps {
  holdMs: number;
  onTrigger: () => void;
  disabled?: boolean;
  active?: boolean;
}

export default function SosButton({ holdMs, onTrigger, disabled, active }: SosButtonProps) {
  const [progress] = useState(() => new Animated.Value(0));
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firedRef = useRef(false);
  const [holding, setHolding] = useState(false);

  const duration = Math.max(500, holdMs > 0 ? holdMs : 5000);
  const blocked = disabled === true || active === true;

  const clearTimer = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  const fire = useCallback(() => {
    if (firedRef.current) return;
    firedRef.current = true;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    onTrigger();
  }, [onTrigger]);

  useEffect(
    () => () => {
      clearTimer();
      progress.stopAnimation();
    },
    [clearTimer, progress]
  );

  const handlePressIn = useCallback(() => {
    if (blocked) return;
    firedRef.current = false;
    setHolding(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => undefined);
    progress.stopAnimation();
    progress.setValue(0);
    Animated.timing(progress, {
      toValue: 1,
      duration,
      easing: Easing.linear,
      useNativeDriver: false,
    }).start(({ finished }) => {
      if (finished) fire();
    });
    clearTimer();
    timeoutRef.current = setTimeout(fire, duration + 60);
  }, [blocked, clearTimer, duration, fire, progress]);

  const handlePressOut = useCallback(() => {
    setHolding(false);
    clearTimer();
    progress.stopAnimation();
    if (!firedRef.current) {
      Animated.timing(progress, {
        toValue: 0,
        duration: 180,
        easing: Easing.out(Easing.quad),
        useNativeDriver: false,
      }).start();
    }
  }, [clearTimer, progress]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') handlePressOut();
    });
    const blur = AppState.addEventListener('blur', handlePressOut);
    return () => { sub.remove(); blur.remove(); };
  }, [handlePressOut]);

  const ringScale = progress.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] });
  const ringOpacity = progress.interpolate({ inputRange: [0, 0.04, 1], outputRange: [0, 0.9, 1] });

  return (
    <View style={styles.wrap}>
      <View style={styles.ringOuter}>
        <Animated.View
          style={[styles.ringProgress, { opacity: ringOpacity, transform: [{ scale: ringScale }] }]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('hold_to_send')}
          disabled={blocked}
          onPressIn={handlePressIn}
          onPressOut={handlePressOut}
          style={({ pressed }) => [
            styles.button,
            pressed && !blocked && styles.buttonPressed,
            active && styles.buttonActive,
            disabled && styles.buttonDisabled,
          ]}
        >
          <Text style={styles.buttonText}>SOS</Text>
        </Pressable>
      </View>
      <Text style={styles.label}>{holding ? t('release_to_cancel') : t('hold_seconds', { n: duration / 1000 })}</Text>

    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.lg,
  },
  ringOuter: {
    borderRadius: 116,
    backgroundColor: colors.primaryContainer,
    width: 232,
    height: 232,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringProgress: {
    position: 'absolute',
    width: 232,
    height: 232,
    borderRadius: 116,
    borderWidth: 6,
    borderColor: colors.danger,
  },
  button: {
    width: 198,
    height: 198,
    borderRadius: 99,
    backgroundColor: colors.danger,
    borderWidth: 0,
    borderColor: colors.dangerPressed,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonPressed: {
    backgroundColor: colors.dangerPressed,
  },
  buttonActive: {
    backgroundColor: colors.ok,
    borderColor: colors.ok,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  buttonText: {
    color: colors.white,
    fontSize: 53,
    fontWeight: '800',
    letterSpacing: 3,
  },
  label: {
    color: colors.text,
    fontSize: font.h3,
    fontWeight: '600',
    textAlign: 'center',
  },
  hint: {
    color: colors.muted,
    fontSize: font.small,
    textAlign: 'center',
  },
});
