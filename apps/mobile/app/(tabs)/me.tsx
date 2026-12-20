import React, { useEffect, useState } from 'react';
import { Link } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { mobileApi, type ProfileSummary } from '../../src/lib/endpoints';
import { colors, spacing } from '../../src/theme';

export default function MeScreen(): React.ReactElement {
  const palette = useColorScheme() === 'dark' ? colors.dark : colors.light;
  const [profile, setProfile] = useState<ProfileSummary | null>(null);

  useEffect(() => {
    let active = true;
    mobileApi
      .getMe()
      .then((res) => {
        if (active) setProfile(res);
      })
      .catch(() => {
        if (active) setProfile(null);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <ScrollView contentContainerStyle={[styles.container, { backgroundColor: palette.bg }]}>
      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.name, { color: palette.text }]}>{profile?.displayName ?? 'Not signed in'}</Text>
        <Text style={{ color: palette.textMuted }}>
          {profile ? `${profile.role} · ${profile.timezone}` : 'Sign in to sync your missions and focus sessions.'}
        </Text>
      </View>

      <Link href="/auth" asChild>
        <Pressable style={[styles.linkBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Text style={{ color: palette.accent, fontWeight: '600' }}>{profile ? 'Switch account' : 'Sign in'}</Text>
        </Pressable>
      </Link>
      <Link href="/settings" asChild>
        <Pressable style={[styles.linkBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Text style={{ color: palette.text, fontWeight: '600' }}>Settings & privacy</Text>
        </Pressable>
      </Link>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.md, gap: spacing.sm },
  card: { borderWidth: 1, borderRadius: 12, padding: spacing.md, gap: 4 },
  name: { fontSize: 18, fontWeight: '700' },
  linkBtn: { borderWidth: 1, borderRadius: 10, padding: spacing.md },
});
