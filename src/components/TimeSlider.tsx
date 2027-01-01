/**
 * The moment the map and list describe: a large clock time and a slider over
 * the hours of daylight. On today it follows the clock until it is moved;
 * "Now" puts it back.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Slider from '@react-native-community/slider';
import { TouchableOpacity } from 'react-native-gesture-handler';

import { AMSTERDAM_LAT, AMSTERDAM_LNG, AMSTERDAM_TZ } from '@/src/engines/scoring';
import { sunriseHour, sunsetHour } from '@/src/engines/solar';
import { stepTime } from '@/src/engines/sunDay';
import { useVisitStep } from '@/src/hooks/useTerraceSun';
import { useStrings } from '@/src/i18n/useStrings';
import { haptics } from '@/src/lib/haptics';
import { selectedDateStr, useTimeStore } from '@/src/store/timeStore';
import { fonts, fontSizes, palette, radii, spacing } from '@/src/theme/tokens';

/** Hours after the chosen one that the score and weather strip look at. */
const WINDOW_HOURS = 2;
/** The map and list follow once the thumb rests this long. */
const SETTLE_MS = 120;

export function TimeSlider() {
  const t = useStrings();
  const dateOffset = useTimeStore((s) => s.dateOffset);
  const fromHour = useTimeStore((s) => s.fromHour);
  const live = useTimeStore((s) => s.live);
  const setRange = useTimeStore((s) => s.setRange);
  const resetToNow = useTimeStore((s) => s.resetToNow);
  const step = useVisitStep();

  const { first, last } = useMemo(() => {
    const date = selectedDateStr(dateOffset);
    return {
      first: sunriseHour(date, AMSTERDAM_LAT, AMSTERDAM_LNG, AMSTERDAM_TZ),
      last: sunsetHour(date, AMSTERDAM_LAT, AMSTERDAM_LNG, AMSTERDAM_TZ),
    };
  }, [dateOffset]);

  /** Hour under the thumb while dragging; the rest of the app waits. */
  const [draft, setDraft] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const commit = (hour: number) => {
    if (timer.current) clearTimeout(timer.current);
    if (hour !== fromHour) setRange(hour, Math.min(hour + WINDOW_HOURS, last));
  };
  const handleMove = (hour: number) => {
    if (hour === (draft ?? fromHour)) return;
    haptics.selection();
    setDraft(hour);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => commit(hour), SETTLE_MS);
  };
  const handleRelease = (hour: number) => {
    commit(hour);
    setDraft(null);
  };

  const shown = draft != null ? stepTime(draft * 4) : stepTime(step);

  return (
    <View style={styles.row}>
      <Text style={styles.time} accessibilityElementsHidden importantForAccessibility="no">
        {shown}
      </Text>
      <Slider
        style={styles.slider}
        minimumValue={first}
        maximumValue={last}
        step={1}
        value={Math.max(first, Math.min(last, draft ?? fromHour))}
        onValueChange={handleMove}
        onSlidingComplete={handleRelease}
        minimumTrackTintColor={palette.cocoa}
        maximumTrackTintColor={palette.mistDeep}
        thumbTintColor={palette.cocoa}
        accessibilityLabel={t.timeSliderA11y}
        accessibilityValue={{ text: shown }}
      />
      {dateOffset === 0 && !live ? (
        <TouchableOpacity
          onPress={() => {
            haptics.light();
            setDraft(null);
            resetToNow();
          }}
          activeOpacity={0.7}
          style={styles.now}
          accessibilityRole="button"
        >
          <Text style={styles.nowText}>{t.now}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 52,
    paddingHorizontal: spacing.lg,
  },
  time: {
    minWidth: 82,
    fontFamily: fonts.displayBold,
    fontSize: fontSizes.xxl,
    lineHeight: 34,
    color: palette.ink,
    fontVariant: ['tabular-nums'],
  },
  slider: { flex: 1, height: 44 },
  now: {
    minWidth: 52,
    height: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: palette.cocoa,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nowText: { fontFamily: fonts.bodySemibold, fontSize: fontSizes.md, color: palette.cocoa },
});
