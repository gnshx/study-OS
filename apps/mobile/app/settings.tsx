import React from 'react';
import { StyleSheet, Text, View, useColorScheme } from 'react-native';
import { colors, spacing } from '../src/theme';

export default function SettingsScreen(): React.ReactElement {
  const palette = useColorScheme() === 'dark' ? colors.dark : colors.light;

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      <Text style={[styles.heading, { color: palette.text }]}>Settings & Privacy</Text>
      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.title, { color: palette.text }]}>Notifications & quiet hours</Text>
        <Text style={{ color: palette.textMuted, fontSize: 13 }}>
          Push tokens are registered via POST /api/v1/notifications/devices and encrypted with AES-256-GCM on the API.
        </Text>
      </View>
      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.title, { color: palette.text }]}>Data export & account deletion</Text>
        <Text style={{ color: palette.textMuted, fontSize: 13 }}>
          Use /settings on the web app or /api/v1/me/data-requests to request exports or permanent deletion.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: spacing.md, gap: spacing.md },
  heading: { fontSize: 22, fontWeight: '700' },
  card: { borderWidth: 1, borderRadius: 12, padding: spacing.md, gap: 4 },
  title: { fontSize: 15, fontWeight: '600' },
});
