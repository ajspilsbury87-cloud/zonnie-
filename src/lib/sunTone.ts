/**
 * The colour of sun that is running out. A terrace in the sun is amber while
 * there is plenty left, orange in its last hour and red in its last quarter of
 * an hour: the same run of colour as the sky in the app icon.
 */
import type { SunOutlook } from '@/src/engines/sunDay';
import { palette } from '@/src/theme/tokens';

export type SunTone = 'plenty' | 'hour' | 'minutes';

/** Steps are quarters of an hour; `at` is the quarter we are in. */
export function sunTone(sun: Pick<SunOutlook, 'now' | 'at' | 'until' | 'untilSunset'>): SunTone | null {
  if (sun.now !== 'sun') return null;
  const stepsLeft = sun.until - sun.at;
  if (stepsLeft <= 1) return 'minutes';
  if (stepsLeft <= 4) return 'hour';
  return 'plenty';
}

/** Fill, outline, and the text that goes on the fill. */
export const TONE_COLORS: Record<SunTone, { fill: string; edge: string; text: string }> = {
  plenty: { fill: palette.dusk, edge: palette.sunEdge, text: palette.ink },
  hour: { fill: palette.maui, edge: '#9C2E0C', text: palette.ink },
  // Black, not ink: 5.2:1 on the red where ink gives 4.7:1.
  minutes: { fill: palette.lastLight, edge: '#8E0F17', text: palette.black },
};
