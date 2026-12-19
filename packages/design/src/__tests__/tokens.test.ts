import { describe, expect, it } from 'vitest';
import {
  colorTokens,
  getContrastRatio,
  hexToRgb,
  MAX_MOTION_DURATION_MS,
  meetsWcagAA,
  motionDurationsMs,
  radii,
  spacingScale,
  WCAG_AA_NORMAL_RATIO,
} from '../tokens.js';

describe('design tokens', () => {
  it('enforces >= 4.5:1 WCAG AA contrast across light and dark themes', () => {
    for (const themeName of ['light', 'dark'] as const) {
      const tokens = colorTokens[themeName];
      const surfaces = ['bg', 'surface', 'surfaceAlt'] as const;
      const foregrounds = ['text', 'muted', 'primary', 'success', 'warning', 'danger'] as const;

      for (const fg of foregrounds) {
        for (const bg of surfaces) {
          const ratio = getContrastRatio(tokens[fg], tokens[bg]);
          expect(
            ratio,
            `${themeName}: ${fg} (${tokens[fg]}) on ${bg} (${tokens[bg]}) = ${ratio.toFixed(2)}:1`,
          ).toBeGreaterThanOrEqual(WCAG_AA_NORMAL_RATIO);
          expect(meetsWcagAA(tokens[fg], tokens[bg])).toBe(true);
        }
      }

      const onPrimaryRatio = getContrastRatio(tokens.onPrimary, tokens.primary);
      expect(
        onPrimaryRatio,
        `${themeName}: onPrimary (${tokens.onPrimary}) on primary (${tokens.primary}) = ${onPrimaryRatio.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(WCAG_AA_NORMAL_RATIO);
      expect(meetsWcagAA(tokens.onPrimary, tokens.primary)).toBe(true);
    }
  });

  it('defines expected spacing, radii, and restrained motion durations', () => {
    expect(spacingScale).toEqual([4, 8, 12, 16, 24, 32, 48]);
    expect(radii).toEqual({ sm: 8, card: 12, modal: 16, full: 9999 });
    for (const duration of Object.values(motionDurationsMs)) {
      expect(duration).toBeLessThanOrEqual(MAX_MOTION_DURATION_MS);
    }
  });

  it('parses 3- and 6-digit hex colors and rejects invalid values', () => {
    expect(hexToRgb('#fff')).toEqual([255, 255, 255]);
    expect(hexToRgb('#172033')).toEqual([23, 32, 51]);
    expect(() => hexToRgb('rgb(0,0,0)')).toThrow(/Invalid hex color/);
    expect(() => hexToRgb('#12')).toThrow(/Invalid hex color/);
  });
});
