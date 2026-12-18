import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { t } from '../i18n';
import { et } from '../i18n/emergency';
import { setPhoto } from '../services/evidence';
import { saveManualPhoto } from '../services/evidenceSession';
import { useSosSession } from '../services/sosSession';
import { colors, font, radius, spacing } from '../theme';

export default function CameraScreen() {
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // opened from the live SOS panel: the photo goes into that incident
  const { incident } = useLocalSearchParams<{ incident?: string }>();

  const close = useCallback(() => {
    router.back();
  }, []);

  const capture = useCallback(async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const photo = await cameraRef.current?.takePictureAsync({ quality: 0.7, exif: false });
      if (photo?.uri) {
        const session = useSosSession.getState().session;
        if (incident && session && session.id === incident) {
          if (!(await saveManualPhoto(session, photo.uri))) {
            setError('save-failed');
            return;
          }
        } else {
          setPhoto(photo.uri);
        }
        router.back();
        return;
      }
      setError('capture-failed');
    } catch {
      setError('capture-failed');
    } finally {
      setBusy(false);
    }
  }, [busy, incident, ready]);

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
        <Text style={styles.message}>{et('cam_denied')}</Text>
        <Pressable accessibilityRole="button" onPress={requestPermission} style={styles.permit}>
          <Text style={styles.permitText}>{et('cam_allow')}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={close} style={styles.closeWide}>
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
        <Pressable accessibilityRole="button" onPress={close} style={styles.closeButton} accessibilityLabel={t('cancel')}>
          <Text style={[styles.closeText, { color: colors.white }]}>✕</Text>
        </Pressable>
      </View>

      <View style={styles.bottomBar}>
        {error ? <Text style={styles.error}>{error === 'save-failed' ? et('ev_save_error') : et('cam_failed')}</Text> : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={et('ev_photo')}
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
    color: colors.white,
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
    borderColor: colors.white,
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
    backgroundColor: colors.white,
  },
  error: {
    color: colors.danger,
    fontSize: font.small,
    fontWeight: '600',
  },
});
