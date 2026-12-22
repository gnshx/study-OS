import React, { useEffect, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { OfflineBanner } from '../../src/components/OfflineBanner';
import {
  type FocusActionName,
  type FocusSession,
  mobileApi,
} from '../../src/lib/endpoints';
import { colors, spacing } from '../../src/theme';

function computeRemainingSeconds(session: FocusSession, nowMs: number): number {
  if (session.state === 'completed' || session.state === 'cancelled') {
    return 0;
  }
  let elapsed = session.accumulatedSeconds;
  if (session.state === 'running' && session.runningSince) {
    const startedMs = Date.parse(session.runningSince);
    if (Number.isFinite(startedMs)) {
      elapsed += Math.max(0, (nowMs - startedMs) / 1000);
    }
  }
  return Math.max(0, Math.floor(session.durationSeconds - elapsed));
}

function formatClock(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function FocusSessionScreen(): React.ReactElement {
  const { id } = useLocalSearchParams<{ id: string }>();
  const palette = useColorScheme() === 'dark' ? colors.dark : colors.light;
  const [session, setSession] = useState<FocusSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let active = true;
    setLoading(true);
    setError(null);

    const request =
      id === 'new'
        ? mobileApi.createSession({
            scope: 'personal',
            title: 'Focused study session',
            goal: 'Complete one concrete study block.',
            durationSeconds: 1500,
          })
        : mobileApi.getSession(id);

    request
      .then((res) => {
        if (!active) return;
        setSession(res);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Could not load focus session.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [id]);

  const handleAction = async (action: FocusActionName) => {
    if (!session) return;
    setActing(true);
    setError(null);
    try {
      const updated = await mobileApi.sessionAction(session.id, action, session.version);
      setSession(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not ${action} session.`);
    } finally {
      setActing(false);
    }
  };

  const remainingSeconds = session
    ? computeRemainingSeconds(session, Date.parse(session.serverTime) || Date.now())
    : 0;

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      <OfflineBanner visible={Boolean(error)} message={error ?? undefined} />
      {loading ? (
        <ActivityIndicator color={palette.accent} />
      ) : (
        <>
          <Text style={[styles.title, { color: palette.text }]}>
            {session?.title ?? 'Focus Session'}
          </Text>
          {session ? (
            <>
              <Text style={[styles.clock, { color: palette.accent }]}>
                {formatClock(remainingSeconds)}
              </Text>
              <Text style={{ color: palette.textMuted }}>
                {session.state} · {Math.round(session.durationSeconds / 60)} min · v{session.version}
              </Text>
            </>
          ) : (
            <Text style={{ color: palette.textMuted }}>Session unavailable.</Text>
          )}
        </>
      )}

      <View style={styles.actions}>
        {session?.state === 'scheduled' ? (
          <Pressable
            disabled={acting}
            style={[styles.btn, { backgroundColor: palette.accent, opacity: acting ? 0.6 : 1 }]}
            onPress={() => void handleAction('start')}
          >
            <Text style={{ color: palette.accentText, fontWeight: '600' }}>Start</Text>
          </Pressable>
        ) : null}
        {session?.state === 'running' ? (
          <Pressable
            disabled={acting}
            style={[styles.btn, { backgroundColor: palette.accent, opacity: acting ? 0.6 : 1 }]}
            onPress={() => void handleAction('pause')}
          >
            <Text style={{ color: palette.accentText, fontWeight: '600' }}>Pause</Text>
          </Pressable>
        ) : null}
        {session?.state === 'paused' ? (
          <Pressable
            disabled={acting}
            style={[styles.btn, { backgroundColor: palette.accent, opacity: acting ? 0.6 : 1 }]}
            onPress={() => void handleAction('resume')}
          >
            <Text style={{ color: palette.accentText, fontWeight: '600' }}>Resume</Text>
          </Pressable>
        ) : null}
        {session && session.state !== 'completed' && session.state !== 'cancelled' ? (
          <Pressable
            disabled={acting}
            style={[styles.secondaryBtn, { borderColor: palette.border, opacity: acting ? 0.6 : 1 }]}
            onPress={() => void handleAction('finish')}
          >
            <Text style={{ color: palette.danger, fontWeight: '600' }}>Finish</Text>
          </Pressable>
        ) : null}
        <Pressable
          style={[styles.secondaryBtn, { borderColor: palette.border }]}
          onPress={() => router.back()}
        >
          <Text style={{ color: palette.text }}>Exit Focus</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: spacing.md, gap: spacing.md },
  title: { fontSize: 24, fontWeight: '700' },
  clock: { fontSize: 40, fontWeight: '700', fontVariant: ['tabular-nums'] },
  actions: { gap: spacing.sm, marginTop: spacing.md },
  btn: { borderRadius: 10, padding: spacing.md, alignItems: 'center' },
  secondaryBtn: { borderWidth: 1, borderRadius: 10, padding: spacing.md, alignItems: 'center' },
});
