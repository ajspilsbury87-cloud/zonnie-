/**
 * A terrace's day as one bar: amber where the tables have sun, pale yellow for
 * part shade, grey for shade, and a mark at the moment being looked at.
 *
 * On a thin bar the mark is a pin: a dot above the bar on a stem through it,
 * like the thumb of the time slider. A dash inside a bar 8 points high was
 * too easy to miss. A tall bar keeps the plain line; it has a label under it.
 */
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import { dayStretches, stepTime, type SunDay } from '@/src/engines/sunDay';
import { useStrings } from '@/src/i18n/useStrings';
import { palette } from '@/src/theme/tokens';

const COLORS = { sun: palette.sun, part: palette.sunPart, shade: palette.shade } as const;

interface DayBarProps {
  day: SunDay;
  /** First and last step shown (daylightRange). */
  from: number;
  to: number;
  /** The moment to mark, as a step. */
  at: number;
  height: number;
  radius?: number;
  /** Mark the moment with a pin above the bar. Default: on bars up to 12 high. */
  pin?: boolean;
}

/** Width of the pin's head; it stands this far above the bar, plus a gap. */
const PIN = 8;

export const DayBar = memo(function DayBar({ day, from, to, at, height, radius, pin }: DayBarProps) {
  const t = useStrings();
  const stretches = dayStretches(day, from, to);
  let step = from;
  const sunny: string[] = [];
  for (const s of stretches) {
    if (s.kind === 'sun') sunny.push(`${stepTime(step)}–${stepTime(step + s.steps)}`);
    step += s.steps;
  }
  const mark = ((at - from) / (to - from)) * 100;
  const marked = mark >= 0 && mark <= 100;
  const pinned = pin ?? height <= 12;

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={sunny.length > 0 ? t.dayBarA11y(sunny.join(', ')) : t.dayBarNoneA11y}
      style={pinned ? styles.roomForPin : undefined}
    >
      <View style={[styles.bar, { height, borderRadius: radius ?? height / 2 }]}>
        {stretches.map((s, i) => (
          <View key={i} style={{ flex: s.steps, backgroundColor: COLORS[s.kind] }} />
        ))}
        {marked && !pinned ? <View style={[styles.mark, { left: `${mark}%` }]} /> : null}
      </View>
      {marked && pinned ? (
        <View pointerEvents="none" style={[styles.pin, { left: `${mark}%` }]}>
          <View style={styles.pinHead} />
          <View style={styles.pinStem} />
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    overflow: 'hidden',
    backgroundColor: palette.shade,
  },
  mark: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 3,
    marginLeft: -1.5,
    backgroundColor: palette.ink,
  },
  roomForPin: { paddingTop: PIN + 1 },
  // Outside the bar, which clips its own corners.
  pin: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: PIN,
    marginLeft: -PIN / 2,
    alignItems: 'center',
  },
  pinHead: { width: PIN, height: PIN, borderRadius: PIN / 2, backgroundColor: palette.ink },
  pinStem: { flex: 1, width: 2.5, marginTop: -1, backgroundColor: palette.ink },
});
