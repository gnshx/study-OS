import React from "react";
import { StyleSheet, View, Text, useColorScheme } from "react-native";
import { palette, spacing, radius } from "../theme";

export function Screen({ children }: { children: React.ReactNode }) {
  const scheme = useColorScheme();
  const c = scheme === "dark" ? palette.dark : palette.light;
  return <View style={[styles.screen, { backgroundColor: c.bg }]}>{children}</View>;
}

export function Card({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children?: React.ReactNode;
}) {
  const scheme = useColorScheme();
  const c = scheme === "dark" ? palette.dark : palette.light;
  return (
    <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
      <Text style={[styles.cardTitle, { color: c.text }]}>{title}</Text>
      {subtitle ? <Text style={[styles.cardSubtitle, { color: c.textMuted }]}>{subtitle}</Text> : null}
      {children}
    </View>
  );
}

export function StatusBanner({
  tone = "warn",
  text,
}: {
  tone?: "warn" | "danger" | "success";
  text: string;
}) {
  const scheme = useColorScheme();
  const c = scheme === "dark" ? palette.dark : palette.light;
  const borderColor = tone === "danger" ? c.danger : tone === "success" ? c.success : c.warn;
  return (
    <View style={[styles.banner, { backgroundColor: c.surfaceMuted, borderColor }]}>
      <Text style={{ color: c.text, fontSize: 13 }}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    padding: spacing.lg,
    gap: spacing.md,
  },
  card: {
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: "600",
  },
  cardSubtitle: {
    fontSize: 13,
    lineHeight: 18,
  },
  banner: {
    borderWidth: 1,
    borderRadius: radius.sm,
    padding: spacing.md,
  },
});
