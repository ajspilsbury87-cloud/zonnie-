/**
 * Zonnie design tokens: the "Last light" identity.
 *
 * Paper and ink carry the app. Colour is kept for the sun: three tones that
 * follow the sky of the app icon from amber down to red, and that count down
 * the sun a terrace has left (see `sunTone`).
 *
 * The older names (`peach`, `burnt`, `cream`...) are kept as aliases so the
 * screens that use them don't all have to change at once. New code should use
 * the names in the first two groups.
 */

import { bandForScore } from '@/src/engines/bands';

export const palette = {
  // Ground and text.
  paper: '#F3F3F0',
  ink: '#111111',
  inkSoft: '#5F5F5C',
  white: '#FFFFFF',
  black: '#000000',
  /** Ground after sunset. */
  ember: '#1A0D0A',

  // The sky of the icon, from top to bottom. Text on all of these is `ink`
  // (14.7:1, 8.9:1, 6.2:1 and 4.7:1). They are fills, never text on paper.
  glow: '#FFE08F',
  dusk: '#FF9A1F',
  maui: '#FF5F2E',
  lastLight: '#F0323C',
  /** The red, deep enough to be text on paper or white (5.9:1 and 6.6:1). */
  redText: '#C2201F',

  // Sun scale: the only colours that say anything about the sun. Amber is sun,
  // pale yellow is part shade, grey is shade. Text on all three is `ink`.
  // Don't use them for buttons or decoration.
  sun: '#FF9A1F',
  sunPart: '#FFE08F',
  shade: '#CFCFCA',
  // Outlines, so the scale also holds on a pale map or a white sheet.
  sunEdge: '#9A5200',
  sunPartEdge: '#B98A1E',
  shadeEdge: '#85857F',

  // Older names, mapped onto the new palette.
  cream: '#FFF1CC', // pale glow: soft tint, and text on ink
  mustard: '#FFE08F', // → glow
  peach: '#FF9A1F', // → dusk
  orange: '#FF5F2E', // → maui
  burnt: '#C2201F', // → redText
  terracotta: '#A81B1B',
  cocoa: '#111111', // → ink
  sand: '#F3F3F0', // → paper
  sandDeep: '#E8E8E4',
  mist: '#DADAD5',
  mistDeep: '#7E7E79',
  amber: '#FF9A1F', // → dusk
  amberDeep: '#C2201F', // → redText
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
  bg: palette.ember,
  bgElevated: '#2A1712',
  text: palette.paper,
  textMuted: '#B5ABA7',
  border: '#3D2720',
  accent: palette.peach,
  accentSecondary: palette.burnt,
  positive: '#22D38F',
} as const;

export type ThemeColors = typeof lightTheme;

export const fonts = {
  /** Extra wide and heavy. Headlines and times only, always in capitals. */
  headline: 'ArchivoExpanded_900Black',
  display: 'Archivo_600SemiBold',
  displayItalic: 'Archivo_500Medium_Italic',
  /** Names and numbers that need weight but not the width of a headline. */
  displayBold: 'Archivo_800ExtraBold',
  body: 'Archivo_400Regular',
  bodyMedium: 'Archivo_500Medium',
  bodySemibold: 'Archivo_600SemiBold',
} as const;

/**
 * A headline: wide, heavy capitals. The letters are about half as wide again
 * as the body face, so pass a size a step smaller than you would otherwise.
 */
export function headline(fontSize: number) {
  return {
    fontFamily: fonts.headline,
    fontSize,
    lineHeight: Math.round(fontSize * 1.12),
    textTransform: 'uppercase',
    letterSpacing: 0,
  } as const;
}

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

/** Ink or pale cream, whichever reads better on the given fill (#RRGGBB). */
export function textOn(fill: string): string {
  const channel = (i: number) => {
    const c = parseInt(fill.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  // Above this, ink has the better contrast of the two.
  return luminance > 0.19 ? palette.ink : palette.cream;
}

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
