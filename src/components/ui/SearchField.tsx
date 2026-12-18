import { MaterialIcons } from '@expo/vector-icons';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import { t } from '../../i18n';
import { colors, font, radius, spacing } from '../../theme';

export interface SearchFieldProps {
  value: string;
  onChange: (v: string) => void;
  onRefresh: () => void;
  refreshing?: boolean;
}

export default function SearchField({
  value,
  onChange,
  onRefresh,
  refreshing,
}: SearchFieldProps) {
  return (
    <View style={styles.row}>
      <View style={styles.field}>
        <MaterialIcons name="search" size={18} color={colors.muted} style={styles.searchIcon} />
        <TextInput
          style={styles.input}
          value={value}
          onChangeText={onChange}
          placeholder={t('search_real_services')}
          placeholderTextColor={colors.muted}
        />
      </View>
      {refreshing ? (
        <View style={styles.refresh}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          onPress={onRefresh}
          hitSlop={8}
          style={styles.refresh}
        >
          <MaterialIcons name="refresh" size={24} color={colors.primary} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginHorizontal: spacing.md,
  },
  field: {
    flex: 1,
    justifyContent: 'center',
  },
  searchIcon: {
    position: 'absolute',
    left: 12,
    zIndex: 1,
  },
  input: {
    flex: 1,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingLeft: 38,
    paddingVertical: 12,
    backgroundColor: colors.white,
    color: colors.text,
    fontSize: font.body,
  },
  refresh: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
