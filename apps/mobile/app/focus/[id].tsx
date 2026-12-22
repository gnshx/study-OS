import React, { useEffect, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { OfflineBanner } from '../../src/components/OfflineBanner';
import { mobileApi, type FocusSessionSummary } from '../../src/lib/endpoints';
import { colors, spacing } from '../../src/theme';

export default function FocusSessionScreen(): React.ReactElement {
  const { id } = useLocalSearchParams<{ id: string }>();
  const palette = useColorScheme() === 'dark' ? colors.dark : colors.light;
  const [session, setSession] = useState<FocusSessionSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let active = true;
    mobileApi
      .getSession(id)
      .then((res) => {
        if (active) {
          setSession(res);
          setError(null);
        }
      })
      .catch(() => {
        if (active) setError('Could not load focus session.');
      });
    return () => {
      active = false;
    };
  }, [id]);

  const handleAction = async (action: 'pause' | 'resume' | 'end') => {
    if (!id) return;
    try {
      const updated =
        action === 'pause'
          ? await mobileApi.pauseSession(id)
          : action === 'resume'
            ? await mobileApi.resumeSession(id)
            : await mobileApi.endSession(id, 'partial_progress');
      setSession(updated);
      setError(null);
    } catch {
      setError(`Could not ${action} session.`);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      <OfflineBanner visible={Boolean(error)} message={error ?? undefined} />
      <Text style={[styles.title, { color: palette.text }]}>{session?.title ?? 'Focus Session'}</Text>
      <Text style={{ color: palette.textMuted }}>
        {session ? `${session.status} · ${session.durationMinutes} min` : 'Loading...'}
      </Text>
      <View style={styles.actions}>
        {session?.status === 'active' ? (
          <Pressable style={[styles.btn, { backgroundColor: palette.accent }]} onPress={() => handleAction('pause')}>
            <Text style={{ color: palette.accentText, fontWeight: '600' }}>Pause</Text>
          </Pressable>
        ) : null}
        {session?.status === 'paused' ? (
          <Pressable style={[styles.btn, { backgroundColor: palette.accent }]} onPress={() => handleAction('resume')}>
            <Text style={{ color: palette.accentText, fontWeight: '600' }}>Resume</Text>
          </Pressable>
        ) : null}
        <Pressable
          style={[styles.secondaryBtn, { borderColor: palette.border }]}
          onPress={() => handleAction('end')}
        >
          <Text style={{ color: palette.danger, fontWeight: '600' }}>End</Text>
        </Pressable>
        <Pressable style={[styles.secondaryBtn, { borderColor: palette.border }]} onPress={() => router.back()}>
          <Text style={{ color: palette.text }}>Exit Focus</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: spacing.md, gap: spacing.md },
  title: { fontSize: 24, fontWeight: '700' },
  actions: { gap: spacing.sm, marginTop: spacing.md },
  btn: { borderRadius: 10, padding: spacing.md, alignItems: 'center' },
  secondaryBtn: { borderWidth: 1, borderRadius: 10, padding: spacing.md, alignItems: 'center' },
});
