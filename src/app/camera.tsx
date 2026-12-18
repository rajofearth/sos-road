import { CameraView, useCameraPermissions } from 'expo-camera';
import { router } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { t } from '../i18n';
import { setPhoto } from '../services/evidence';
import { colors, font, radius, spacing } from '../theme';

export default function CameraScreen() {
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = useCallback(() => {
    router.back();
  }, []);

  const capture = useCallback(async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const photo = await cameraRef.current?.takePictureAsync({ quality: 0.6 });
      if (photo?.uri) {
        setPhoto(photo.uri);
        router.back();
        return;
      }
      setError('capture-failed');
    } catch {
      setError('capture-failed');
    } finally {
      setBusy(false);
    }
  }, [busy, ready]);

  if (!permission) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.text} />
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={styles.center}>
        <Text style={styles.message}>{t('perm_nearby')}</Text>
        <Pressable onPress={requestPermission} style={styles.permit}>
          <Text style={styles.permitText}>{t('perm_button')}</Text>
        </Pressable>
        <Pressable onPress={close} style={styles.closeWide}>
          <Text style={styles.closeText}>{t('cancel')}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <CameraView
        ref={cameraRef}
        style={StyleSheet.absoluteFill}
        facing="back"
        onCameraReady={() => setReady(true)}
      />

      <View style={styles.topBar}>
        <Pressable onPress={close} style={styles.closeButton} accessibilityLabel={t('cancel')}>
          <Text style={styles.closeText}>X</Text>
        </Pressable>
      </View>

      <View style={styles.bottomBar}>
        {error ? <Text style={styles.error}>{t('sos_failed')}</Text> : null}
        <Pressable
          onPress={capture}
          disabled={!ready || busy}
          style={[styles.shutterOuter, (!ready || busy) && styles.shutterDisabled]}
        >
          <View style={styles.shutterInner} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  center: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
    gap: spacing.lg,
  },
  message: {
    color: colors.text,
    fontSize: font.body,
    textAlign: 'center',
  },
  permit: {
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    borderRadius: radius.md,
    backgroundColor: colors.accent,
  },
  permitText: {
    color: colors.text,
    fontSize: font.body,
    fontWeight: '700',
  },
  closeWide: {
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
  },
  topBar: {
    position: 'absolute',
    top: spacing.xxl,
    left: spacing.lg,
    right: spacing.lg,
    flexDirection: 'row',
  },
  closeButton: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeText: {
    color: colors.text,
    fontSize: font.h3,
    fontWeight: '700',
    textAlign: 'center',
  },
  bottomBar: {
    position: 'absolute',
    bottom: spacing.xxl,
    left: 0,
    right: 0,
    alignItems: 'center',
    gap: spacing.md,
  },
  shutterOuter: {
    width: 84,
    height: 84,
    borderRadius: 42,
    borderWidth: 5,
    borderColor: colors.text,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterDisabled: {
    opacity: 0.5,
  },
  shutterInner: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.text,
  },
  error: {
    color: colors.danger,
    fontSize: font.small,
    fontWeight: '600',
  },
});
