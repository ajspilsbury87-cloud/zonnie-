/**
 * Zonnie design tokens — 70s sunset palette.
 *
 * Source: `brand-assets/README.md` and `brand-assets/docs/ASSET-SPECS.md`.
 * The icon and pin SVGs are the visual source of truth; this file mirrors
 * those colors so in-app UI (chips, badges, score bars) stays brand-aligned.
 *
 * Old naming (`amber`, `amberDeep`) is preserved as deprecated aliases so
 * existing imports don't break, but new code should use the named tokens
 * (`peach`, `terracotta`, etc.).
 */

import { bandForScore } from '@/src/engines/bands';

export const palette = {
  // 70s sunset — primary brand
  cream: '#FFE5C2',
  mustard: '#F4D58D',
  peach: '#FBA85A',
  orange: '#E89C5A',
  burnt: '#D9633E',
  terracotta: '#B14222',
  cocoa: '#7A2E14',
  ink: '#2A1F15',
  inkSoft: '#5A4A38',

  // Surfaces (warm-toned to sit alongside the sunset palette)
  sand: '#FFF8F0',
  sandDeep: '#F4ECE0',
  mist: '#E8DCC8',
  mistDeep: '#C8B89A',
  white: '#FFFFFF',

  // Sun scale: the only colours that say anything about the sun. Gold is sun,
  // pale gold is part shade, grey is shade. Text on all three is `ink`
  // (7.9:1, 12.8:1 and 9.8:1). Don't use them for buttons or decoration.
  sun: '#F5A623',
  sunPart: '#FBE3A6',
  shade: '#CFC9C1',
  // Outlines, so the scale also holds on a pale map or a white sheet.
  sunEdge: '#8F5A00',
  sunPartEdge: '#C9A24E',
  shadeEdge: '#8A8279',
  black: '#000000',

  // Deprecated aliases — keep until callsites migrate.
  amber: '#FBA85A', // → peach
  amberDeep: '#D9633E', // → burnt
  blue: '#2D5CF6',
  blueDeep: '#1E40D8',
  leaf: '#0EA66C',
} as const;

export const lightTheme = {
  bg: palette.sand,
  bgElevated: palette.white,
  text: palette.ink,
  textMuted: palette.inkSoft,
  border: palette.mist,
  accent: palette.peach,
  accentSecondary: palette.burnt,
  positive: palette.leaf,
} as const;

export const darkTheme = {
  bg: palette.ink,
  bgElevated: '#1A2236',
  text: palette.sand,
  textMuted: palette.mistDeep,
  border: '#2A3349',
  accent: palette.peach,
  accentSecondary: palette.burnt,
  positive: '#22D38F',
} as const;

export type ThemeColors = typeof lightTheme;

export const fonts = {
  display: 'Fraunces_500Medium',
  displayItalic: 'Fraunces_500Medium_Italic',
  displayBold: 'Fraunces_700Bold',
  body: 'Inter_400Regular',
  bodyMedium: 'Inter_500Medium',
  bodySemibold: 'Inter_600SemiBold',
} as const;

export const fontSizes = {
  xs: 11,
  sm: 13,
  md: 15,
  lg: 17,
  xl: 22,
  xxl: 28,
  display: 36,
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radii = {
  sm: 6,
  md: 10,
  lg: 16,
  pill: 999,
} as const;

/**
 * Sun score → sun-scale colour, for places that only know the score. Where the
 * sun itself is known (map, list, terrace page) use the outlook from sunDay.ts:
 * a terrace in full January sun has a low score but is still gold.
 */
export function scoreToColor(score: number): string {
  switch (bandForScore(score)) {
    case 'full':
    case 'mostly':
    case 'partial': return palette.sun;
    case 'mshade':  return palette.sunPart;
    default:        return palette.shade;
  }
}
