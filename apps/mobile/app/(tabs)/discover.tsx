import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { OfflineBanner } from '../../src/components/OfflineBanner';
import { mobileApi, type DiscoverCandidate } from '../../src/lib/endpoints';
import { colors, spacing } from '../../src/theme';

export default function DiscoverScreen(): React.ReactElement {
  const palette = useColorScheme() === 'dark' ? colors.dark : colors.light;
  const [candidates, setCandidates] = useState<DiscoverCandidate[]>([]);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let active = true;
    mobileApi
      .discoverPartners()
      .then((res) => {
        if (!active) return;
        setCandidates(res.candidates);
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
        <Text style={{ color: palette.textMuted }}>No matches right now. Update your topics in Settings.</Text>
      ) : (
        candidates.map((c) => (
          <View key={c.userId} style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.name, { color: palette.text }]}>{c.displayName}</Text>
            {c.academicStage ? <Text style={{ color: palette.textMuted }}>{c.academicStage}</Text> : null}
            <Text style={{ color: palette.accent, fontSize: 13 }}>{c.sharedTopics.join(' · ')}</Text>
            {c.matchReasons.map((r) => (
              <Text key={r} style={{ color: palette.textMuted, fontSize: 12 }}>
                • {r}
              </Text>
            ))}
          </View>
        ))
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
