import { StyleSheet, Text, View } from 'react-native';

import { colors, font, radius } from '../../theme';

export interface BadgeProps {
  label: string;
}

export default function Badge({ label }: BadgeProps) {
  return (
    <View style={styles.badge}>
      <Text style={styles.text}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderLight,
    backgroundColor: colors.white,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  text: {
    color: colors.muted,
    fontSize: font.tiny,
    fontWeight: '600',
  },
});
