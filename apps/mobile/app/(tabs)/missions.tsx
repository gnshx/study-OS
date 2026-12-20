import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { OfflineBanner } from '../../src/components/OfflineBanner';
import { mobileApi, type MissionSummary } from '../../src/lib/endpoints';
import { colors, spacing } from '../../src/theme';

export default function MissionsScreen(): React.ReactElement {
  const palette = useColorScheme() === 'dark' ? colors.dark : colors.light;
  const [missions, setMissions] = useState<MissionSummary[]>([]);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let active = true;
    mobileApi
      .listMissions()
      .then((res) => {
        if (!active) return;
        setMissions(res.missions);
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
      <Text style={[styles.heading, { color: palette.text }]}>Learning Missions</Text>
      {missions.length === 0 ? (
        <Text style={{ color: palette.textMuted }}>No missions created yet.</Text>
      ) : (
        missions.map((mission) => (
          <View key={mission.id} style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.name, { color: palette.text }]}>{mission.title}</Text>
            <Text style={{ color: palette.textMuted, fontSize: 12 }}>
              {mission.scope} · {mission.status}
              {mission.targetDate ? ` · due ${mission.targetDate}` : ''}
            </Text>
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.md, gap: spacing.sm },
  heading: { fontSize: 22, fontWeight: '700' },
  card: { borderWidth: 1, borderRadius: 12, padding: spacing.md, gap: 4 },
  name: { fontSize: 16, fontWeight: '600' },
});
