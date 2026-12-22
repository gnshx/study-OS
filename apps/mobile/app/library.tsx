import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { OfflineBanner } from '../src/components/OfflineBanner';
import { type ResourceDetail, mobileApi } from '../src/lib/endpoints';
import { colors, spacing } from '../src/theme';

export default function LibraryScreen(): React.ReactElement {
  const palette = useColorScheme() === 'dark' ? colors.dark : colors.light;
  const [resources, setResources] = useState<ResourceDetail[]>([]);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let active = true;
    mobileApi
      .listResources()
      .then((res) => {
        if (!active) return;
        setResources(res.data);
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
      <Text style={[styles.heading, { color: palette.text }]}>Your Library</Text>
      {resources.length === 0 ? (
        <Text style={{ color: palette.textMuted }}>No resources uploaded yet.</Text>
      ) : (
        resources.map((r) => (
          <View
            key={r.id}
            style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
          >
            <Text style={[styles.title, { color: palette.text }]}>{r.title}</Text>
            <Text style={{ color: palette.textMuted, fontSize: 12 }}>
              {r.scope} · {r.kind} · {r.lifecycle}
              {r.version?.pageCount ? ` · ${r.version.pageCount} pages` : ''}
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
  title: { fontSize: 15, fontWeight: '600' },
});
