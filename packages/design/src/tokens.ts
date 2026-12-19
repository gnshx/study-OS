export interface ColorTokens {
  readonly bg: string;
  readonly surface: string;
  readonly surfaceAlt: string;
  readonly text: string;
  readonly muted: string;
  readonly border: string;
  readonly primary: string;
  readonly onPrimary: string;
  readonly success: string;
  readonly warning: string;
  readonly danger: string;
}

export type ThemeName = 'light' | 'dark';

export const colorTokens: Record<ThemeName, ColorTokens> = {
  light: {
    bg: '#F6F7FB',
    surface: '#FFFFFF',
    surfaceAlt: '#EEF0F7',
    text: '#172033',
    muted: '#525F76',
    border: '#D7DCE8',
    primary: '#4F46E5',
    onPrimary: '#FFFFFF',
    success: '#087C63',
    warning: '#9A5700',
    danger: '#BB263B',
  },
  dark: {
    bg: '#10131A',
    surface: '#181C26',
    surfaceAlt: '#242937',
    text: '#F4F6FB',
    muted: '#B4BDD0',
    border: '#373F50',
    primary: '#A5B4FC',
    onPrimary: '#171934',
    success: '#5EEAD4',
    warning: '#FBBF24',
    danger: '#FCA5A5',
  },
} as const;

export const spacingScale = [4, 8, 12, 16, 24, 32, 48] as const;

export const spacing = {
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  6: 24,
  8: 32,
  12: 48,
} as const;

export const radii = {
  sm: 8,
  card: 12,
  modal: 16,
  full: 9999,
} as const;

export interface TypeStyle {
  readonly fontSizePx: number;
  readonly lineHeightPx: number;
  readonly fontWeight: number;
}

export const fontFamilies = {
  sans: 'Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
} as const;

export const typography = {
  pageTitle: { fontSizePx: 28, lineHeightPx: 36, fontWeight: 600 },
  section: { fontSizePx: 20, lineHeightPx: 28, fontWeight: 600 },
  body: { fontSizePx: 16, lineHeightPx: 24, fontWeight: 400 },
  supporting: { fontSizePx: 14, lineHeightPx: 20, fontWeight: 400 },
  meta: { fontSizePx: 12, lineHeightPx: 16, fontWeight: 500 },
} as const satisfies Record<string, TypeStyle>;

export const motionDurationsMs = {
  instant: 0,
  fast: 120,
  normal: 180,
} as const;

export const MAX_MOTION_DURATION_MS = 200;

export const motionEasing = {
  standard: 'cubic-bezier(0.2, 0, 0, 1)',
} as const;

export const designTokens = {
  colors: colorTokens,
  spacingScale,
  spacing,
  radii,
  fontFamilies,
  typography,
  motionDurationsMs,
  motionEasing,
} as const;

const HEX_COLOR_REGEX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function hexToRgb(hex: string): readonly [number, number, number] {
  const trimmed = hex.trim();
  const match = HEX_COLOR_REGEX.exec(trimmed);
  if (match === null || match[1] === undefined) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  const raw = match[1];
  const expanded =
    raw.length === 3
      ? `${raw[0] ?? ''}${raw[0] ?? ''}${raw[1] ?? ''}${raw[1] ?? ''}${raw[2] ?? ''}${raw[2] ?? ''}`
      : raw;

  const r = Number.parseInt(expanded.slice(0, 2), 16);
  const g = Number.parseInt(expanded.slice(2, 4), 16);
  const b = Number.parseInt(expanded.slice(4, 6), 16);
  return [r, g, b];
}

function linearizeChannel(channelByte: number): number {
  const normalized = channelByte / 255;
  if (normalized <= 0.04045) {
    return normalized / 12.92;
  }
  return Math.pow((normalized + 0.055) / 1.055, 2.4);
}

/**
 * Computes WCAG 2.x relative luminance in [0, 1] for an sRGB hex color.
 */
export function getRelativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return (
    0.2126 * linearizeChannel(r) +
    0.7152 * linearizeChannel(g) +
    0.0722 * linearizeChannel(b)
  );
}

/**
 * Computes WCAG 2.x contrast ratio in [1, 21] between two sRGB hex colors.
 */
export function getContrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = getRelativeLuminance(foregroundHex);
  const l2 = getRelativeLuminance(backgroundHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export const WCAG_AA_NORMAL_RATIO = 4.5;
export const WCAG_AA_LARGE_RATIO = 3.0;

export function meetsWcagAA(
  foregroundHex: string,
  backgroundHex: string,
  largeText = false,
): boolean {
  const threshold = largeText ? WCAG_AA_LARGE_RATIO : WCAG_AA_NORMAL_RATIO;
  return getContrastRatio(foregroundHex, backgroundHex) >= threshold;
}
