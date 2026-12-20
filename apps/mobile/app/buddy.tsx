import React from 'react';
import { StyleSheet, Text, View, useColorScheme } from 'react-native';
import { colors, spacing } from '../src/theme';

export default function BuddyScreen(): React.ReactElement {
  const palette = useColorScheme() === 'dark' ? colors.dark : colors.light;

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      <Text style={[styles.heading, { color: palette.text }]}>StudyBuddy</Text>
      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={{ color: palette.textMuted }}>
          Source-grounded chat, consented memory review, and plan proposal confirmation connect to
          `/api/v1/buddy/*`. Full interactive thread UI unlocks once Expo packages are installed.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: spacing.md, gap: spacing.md },
  heading: { fontSize: 22, fontWeight: '700' },
  card: { borderWidth: 1, borderRadius: 12, padding: spacing.md },
});
