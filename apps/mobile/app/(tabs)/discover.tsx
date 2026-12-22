import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { OfflineBanner } from '../../src/components/OfflineBanner';
import { type PublicProfileProjection, mobileApi } from '../../src/lib/endpoints';
import { colors, spacing } from '../../src/theme';

export default function DiscoverScreen(): React.ReactElement {
  const palette = useColorScheme() === 'dark' ? colors.dark : colors.light;
  const [candidates, setCandidates] = useState<PublicProfileProjection[]>([]);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let active = true;
    mobileApi
      .discoverPartners()
      .then((res) => {
        if (!active) return;
        setCandidates(res.data);
        setOffline(false);
      })
      .catch(() => {
        if (active) setOffline(true);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <ScrollView contentContainerStyle={[styles.container, { backgroundColor: palette.bg }]}>
      <OfflineBanner visible={offline} />
      <Text style={[styles.heading, { color: palette.text }]}>Study partners</Text>
      <Text style={[styles.sub, { color: palette.textMuted }]}>
        Matched by shared topics, goals, and overlapping study availability.
      </Text>
      {candidates.length === 0 ? (
        <Text style={{ color: palette.textMuted }}>
          No matches right now. Update your topics in Settings.
        </Text>
      ) : (
        candidates.map((c) => {
          const metaParts = [c.declaredLevel, c.fieldOfStudy, c.universityLabel].filter(Boolean);
          return (
            <View
              key={c.userId}
              style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
            >
              <Text style={[styles.name, { color: palette.text }]}>{c.displayName}</Text>
              {metaParts.length > 0 ? (
                <Text style={{ color: palette.textMuted, fontSize: 13 }}>
                  {metaParts.join(' · ')}
                </Text>
              ) : null}
              <Text style={{ color: palette.accent, fontSize: 12 }}>
                {c.style.replace(/_/g, ' ')}
                {c.hasScheduleOverlap ? ' · Schedule overlap' : ''}
              </Text>
              {c.discoverableGoals.length > 0 ? (
                <Text style={{ color: palette.text, fontSize: 13 }}>
                  Goals: {c.discoverableGoals.map((g) => g.title).join(', ')}
                </Text>
              ) : null}
              {(c.matchReasons ?? []).map((r) => (
                <Text key={r} style={{ color: palette.textMuted, fontSize: 12 }}>
                  • {r}
                </Text>
              ))}
            </View>
          );
        })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.md, gap: spacing.sm },
  heading: { fontSize: 22, fontWeight: '700' },
  sub: { fontSize: 13, marginBottom: spacing.xs },
  card: { borderWidth: 1, borderRadius: 12, padding: spacing.md, gap: 4 },
  name: { fontSize: 16, fontWeight: '600' },
});
