/** Puts a sun outlook into words. The one place that phrases "Sun until 15:15". */
import { stepTime, type SunOutlook } from '@/src/engines/sunDay';
import type { Strings } from '@/src/i18n/strings';

export function sunLine(sun: SunOutlook, t: Strings): string {
  switch (sun.now) {
    case 'sun':
      return sun.untilSunset ? t.sunUntilSunset : t.sunUntil(stepTime(sun.until));
    case 'part':
      return t.partSunUntil(stepTime(sun.until));
    case 'overcast':
      return sun.next ? t.sunFrom(stepTime(sun.next.from)) : t.tooCloudy;
    default:
      return sun.next ? t.sunFrom(stepTime(sun.next.from)) : t.noMoreSun;
  }
}

/** What follows "Sun until 15:15": more part shade, or a later stretch of sun. */
export function sunAfterLine(sun: SunOutlook, t: Strings): string | null {
  if (sun.now === 'sun') {
    if (sun.partUntil != null) return t.thenPartUntil(stepTime(sun.partUntil));
    if (sun.next) return t.thenSunAgain(stepTime(sun.next.from));
    return null;
  }
  if (!sun.next) return null;
  return sun.next.untilSunset
    ? t.untilSunsetThen
    : t.untilThen(stepTime(sun.next.until));
}

/** "2 hours 15 min" for a number of 15-minute steps. */
export function stepsText(steps: number, t: Strings): string {
  const hours = Math.floor(steps / 4);
  const minutes = (steps % 4) * 15;
  return [hours > 0 ? t.hours(hours) : null, minutes > 0 ? `${minutes} min` : null]
    .filter(Boolean)
    .join(' ');
}
