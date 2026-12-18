// The live camera preview during an SOS with evidence capture on. Its visible
// thumbnail and red dot are the sign the camera is running. Timing, saving and
// the sound clip live in services/evidenceSession so a remount loses nothing.
import { CameraView } from 'expo-camera';
import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { et } from '../../i18n/emergency';
import { cameraFailed, cameraGone, cameraReady } from '../../services/evidenceSession';
import { colors } from '../../theme';

export default function EvidenceCapture({ sessionId }: { sessionId: string }) {
  const cameraRef = useRef<CameraView | null>(null);

  useEffect(() => () => cameraGone(sessionId), [sessionId]);

  const shoot = async (): Promise<string | null> => {
    const photo = await cameraRef.current?.takePictureAsync({ quality: 0.7, shutterSound: false, exif: false });
    return photo?.uri ?? null;
  };

  return (
    <View style={styles.preview} accessible accessibilityLabel={et('ev_title')}>
      <CameraView
        ref={cameraRef}
        style={StyleSheet.absoluteFill}
        facing="back"
        mode="picture"
        animateShutter={false}
        onCameraReady={() => cameraReady(sessionId, shoot)}
        onMountError={() => cameraFailed(sessionId)}
      />
      <View style={styles.dot} />
    </View>
  );
}

const styles = StyleSheet.create({
  preview: {
    width: 64, height: 84, borderRadius: 12, overflow: 'hidden',
    backgroundColor: colors.text,
  },
  dot: {
    position: 'absolute', top: 6, right: 6, width: 10, height: 10, borderRadius: 5,
    backgroundColor: colors.danger, borderWidth: 1.5, borderColor: colors.white,
  },
});
