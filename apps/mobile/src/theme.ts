export const palette = {
  light: {
    bg: "#f7f8fb",
    surface: "#ffffff",
    surfaceMuted: "#eef1f6",
    border: "#d6dce6",
    text: "#111827",
    textMuted: "#4b5563",
    accent: "#2563eb",
    accentText: "#f8fafc",
    success: "#15803d",
    warn: "#b45309",
    danger: "#b91c1c",
  },
  dark: {
    bg: "#0b1020",
    surface: "#111827",
    surfaceMuted: "#1f2937",
    border: "#374151",
    text: "#f3f4f6",
    textMuted: "#9ca3af",
    accent: "#60a5fa",
    accentText: "#0b1020",
    success: "#4ade80",
    warn: "#fbbf24",
    danger: "#f87171",
  },
} as const;

export const colors = palette;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
} as const;
