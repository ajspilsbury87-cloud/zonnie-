/**
 * A terrace's day as one bar: gold where the tables have sun, pale gold for
 * part shade, grey for shade, and a dark mark at the moment being looked at.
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
}

export const DayBar = memo(function DayBar({ day, from, to, at, height, radius }: DayBarProps) {
  const t = useStrings();
  const stretches = dayStretches(day, from, to);
  let step = from;
  const sunny: string[] = [];
  for (const s of stretches) {
    if (s.kind === 'sun') sunny.push(`${stepTime(step)}–${stepTime(step + s.steps)}`);
    step += s.steps;
  }
  const mark = ((at - from) / (to - from)) * 100;

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={sunny.length > 0 ? t.dayBarA11y(sunny.join(', ')) : t.dayBarNoneA11y}
      style={[styles.bar, { height, borderRadius: radius ?? height / 2 }]}
    >
      {stretches.map((s, i) => (
        <View key={i} style={{ flex: s.steps, backgroundColor: COLORS[s.kind] }} />
      ))}
      {mark >= 0 && mark <= 100 ? <View style={[styles.mark, { left: `${mark}%` }]} /> : null}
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
});
