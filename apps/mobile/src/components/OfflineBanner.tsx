import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing } from '../theme';

interface OfflineBannerProps {
  visible: boolean;
  message?: string;
}

export function OfflineBanner({
  visible,
  message = 'You appear to be offline. Changes will retry once connection returns.',
}: OfflineBannerProps): React.ReactElement | null {
  if (!visible) return null;
  return (
    <View style={styles.banner} accessibilityRole="alert">
      <Text style={styles.text}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: colors.light.surfaceMuted,
    borderColor: colors.light.warn,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: spacing.xs + 2,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
  text: {
    color: colors.light.warn,
    fontSize: 13,
    fontWeight: '500',
  },
});
