import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { OfflineBanner } from '../../src/components/OfflineBanner';
import { type SpaceSummary, mobileApi } from '../../src/lib/endpoints';
import { colors, spacing } from '../../src/theme';

export default function SpacesScreen(): React.ReactElement {
  const palette = useColorScheme() === 'dark' ? colors.dark : colors.light;
  const [spaces, setSpaces] = useState<SpaceSummary[]>([]);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let active = true;
    mobileApi
      .listSpaces('mine')
      .then((res) => {
        if (!active) return;
        setSpaces(res.data);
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
      <Text style={[styles.heading, { color: palette.text }]}>Study Spaces</Text>
      {spaces.length === 0 ? (
        <Text style={{ color: palette.textMuted }}>No spaces joined yet.</Text>
      ) : (
        spaces.map((space) => (
          <View
            key={space.id}
            style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
          >
            <Text style={[styles.name, { color: palette.text }]}>{space.title}</Text>
            <Text style={{ color: palette.textMuted, fontSize: 12 }}>
              {space.visibility} · {space.joinPolicy} · {space.memberCount} members
            </Text>
            {space.description ? (
              <Text style={{ color: palette.textMuted }}>{space.description}</Text>
            ) : null}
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
