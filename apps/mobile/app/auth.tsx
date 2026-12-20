import React, { useState } from 'react';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, TextInput, View, useColorScheme } from 'react-native';
import { clearSessionTokens } from '../src/lib/api-client';
import { colors, spacing } from '../src/theme';

export default function AuthScreen(): React.ReactElement {
  const palette = useColorScheme() === 'dark' ? colors.dark : colors.light;
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      <Text style={[styles.heading, { color: palette.text }]}>Sign in to StudyOS</Text>
      <Text style={[styles.sub, { color: palette.textMuted }]}>
        Adults 18+ only. Use your verified university or personal OIDC account once EAS auth is configured.
      </Text>
      <TextInput
        value={email}
        onChangeText={setEmail}
        placeholder="you@university.edu"
        placeholderTextColor={palette.textMuted}
        autoCapitalize="none"
        keyboardType="email-address"
        style={[styles.input, { borderColor: palette.border, color: palette.text, backgroundColor: palette.surface }]}
      />
      <Pressable
        style={[styles.button, { backgroundColor: palette.accent }]}
        onPress={() => {
          setMessage('OIDC sign-in requires configuring EXPO_PUBLIC_API_URL and your identity provider client ID.');
        }}
      >
        <Text style={{ color: palette.accentText, fontWeight: '600' }}>Continue with OIDC</Text>
      </Pressable>
      <Pressable
        style={[styles.secondaryBtn, { borderColor: palette.border }]}
        onPress={async () => {
          await clearSessionTokens();
          router.replace('/(tabs)');
        }}
      >
        <Text style={{ color: palette.text }}>Clear local session & go back</Text>
      </Pressable>
      {message ? <Text style={{ color: palette.warn, fontSize: 13 }}>{message}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: spacing.md, gap: spacing.md },
  heading: { fontSize: 22, fontWeight: '700' },
  sub: { fontSize: 14 },
  input: { borderWidth: 1, borderRadius: 10, padding: spacing.md, fontSize: 15 },
  button: { borderRadius: 10, padding: spacing.md, alignItems: 'center' },
  secondaryBtn: { borderWidth: 1, borderRadius: 10, padding: spacing.md, alignItems: 'center' },
});
