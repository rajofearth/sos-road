import { StyleSheet, Text } from 'react-native';

import { colors, font, spacing } from '../../theme';

export interface SectionTitleProps {
  text: string;
}

export default function SectionTitle({ text }: SectionTitleProps) {
  return <Text style={styles.title}>{text}</Text>;
}

const styles = StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: font.h3,
    fontWeight: '800',
    marginHorizontal: spacing.md,
    marginTop: spacing.xs,
    marginBottom: spacing.xs,
  },
});
