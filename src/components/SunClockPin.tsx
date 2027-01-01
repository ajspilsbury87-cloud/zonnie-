/**
 * The map pin: a teardrop with the time the sun leaves (or arrives) and an arc
 * around the edge showing those hours as on a clock face. 13:00 to 15:15 runs
 * from the 1 to just past the 3, so a longer arc is more sun.
 *
 * Plain Views, no SVG: react-native-svg is a native module, and adding one
 * would mean a new App Store build instead of an over-the-air update.
 */
import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PIN_HEIGHT, PIN_WIDTH } from '@/src/engines/pinLayout';
import { stepTime, type SunOutlook } from '@/src/engines/sunDay';
import { useStrings } from '@/src/i18n/useStrings';
import { sunTone, TONE_COLORS } from '@/src/lib/sunTone';
import { fonts, palette } from '@/src/theme/tokens';

const HEAD = PIN_WIDTH;
const RING = 49;
const RING_WIDTH = 5;
/** Side of the square that, turned 45°, forms the point. */
const TAIL = 24;

// The pin in the sun takes the tone of the time it has left (sunTone.ts).
const SUN = {
  plenty: { ...TONE_COLORS.plenty, groove: '#D97706', arc: palette.glow },
  hour: { ...TONE_COLORS.hour, groove: '#D4431A', arc: palette.glow },
  minutes: { ...TONE_COLORS.minutes, groove: '#C21F2A', arc: palette.glow },
} as const;
const PART = { fill: palette.sunPart, edge: '#6B6B66', text: palette.ink, groove: '#E5BE5A', arc: palette.sun };
const LATER = { fill: palette.white, edge: '#6B6B66', text: palette.ink, groove: palette.mist, arc: palette.sun };

const deg = (n: number) => `${n}deg`;

/**
 * An arc of a ring, clockwise from `start` degrees (0 = 12 o'clock). Two
 * half-circle windows, each with a half ring turned behind it.
 */
function Arc({ start, sweep, color }: { start: number; sweep: number; color: string }) {
  const first = Math.min(sweep, 180);
  const second = Math.max(0, Math.min(sweep, 360) - 180);
  const cap = (angle: number) => (
    <View style={[styles.ringBox, { transform: [{ rotate: deg(angle) }] }]}>
      <View style={[styles.cap, { backgroundColor: color }]} />
    </View>
  );
  return (
    <View style={[styles.ringBox, { transform: [{ rotate: deg(start) }] }]}>
      <View style={[styles.half, styles.right]}>
        <View style={[styles.ringBox, styles.fromRight, { transform: [{ rotate: deg(first - 180) }] }]}>
          <View style={[styles.half, styles.right]}>
            <View style={[styles.ring, styles.fromRight, { borderColor: color }]} />
          </View>
        </View>
      </View>
      {second > 0 ? (
        <View style={[styles.half, styles.left]}>
          <View style={[styles.ringBox, { transform: [{ rotate: deg(second - 180) }] }]}>
            <View style={[styles.half, styles.left]}>
              <View style={[styles.ring, { borderColor: color }]} />
            </View>
          </View>
        </View>
      ) : null}
      {cap(0)}
      {cap(sweep)}
    </View>
  );
}

interface SunClockPinProps {
  sun: SunOutlook;
  selected: boolean;
}

export const SunClockPin = memo(function SunClockPin({ sun, selected }: SunClockPinProps) {
  const t = useStrings();
  const inSun = sun.now === 'sun';
  const tone = sunTone(sun);
  const look = tone ? SUN[tone] : sun.now === 'part' ? PART : LATER;
  const span = inSun ? { from: sun.at, until: sun.until } : sun.next;
  const time = inSun ? stepTime(sun.until) : sun.next ? stepTime(sun.next.from) : '–';
  const edge = { borderColor: selected ? palette.ink : look.edge, borderWidth: selected ? 2.5 : 1 };
  const joinScale = (TAIL - 2 * edge.borderWidth) / TAIL;
  // 12 hours round the clock = 48 steps, 7.5° each.
  const start = span ? (span.from % 48) * 7.5 : 0;
  const sweep = span ? (span.until - span.from) * 7.5 : 0;

  return (
    <View style={styles.pin}>
      <View style={[styles.tail, edge, { backgroundColor: look.fill }]} />
      <View style={[styles.head, edge, { backgroundColor: look.fill }]} />
      {/* Covers the head's outline where it meets the point. */}
      <View
        style={[
          styles.tail,
          { backgroundColor: look.fill, transform: [{ rotate: '45deg' }, { scale: joinScale }] },
        ]}
      />
      <View style={styles.face}>
        <View style={[styles.ring, { borderColor: look.groove }]} />
        {span ? <Arc start={start} sweep={sweep} color={look.arc} /> : null}
        <View style={styles.words}>
          <Text allowFontScaling={false} style={[styles.small, { color: look.text }]}>
            {inSun ? t.pinTo : sun.next ? t.pinFrom : t.pinShade}
          </Text>
          <Text allowFontScaling={false} style={[styles.time, { color: look.text }]}>
            {time}
          </Text>
        </View>
      </View>
    </View>
  );
});

/** A terrace without room for a pin. */
export const SunDot = memo(function SunDot({ now }: { now: SunOutlook['now'] }) {
  const size = now === 'sun' ? 16 : 12;
  const [fill, edge] =
    now === 'sun'
      ? [palette.sun, palette.sunEdge]
      : now === 'part'
        ? [palette.sunPart, palette.sunPartEdge]
        : [palette.shade, palette.shadeEdge];
  return (
    <View style={styles.dotHit}>
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          borderWidth: 1.5,
          backgroundColor: fill,
          borderColor: edge,
        }}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  pin: { width: PIN_WIDTH, height: PIN_HEIGHT },
  head: { position: 'absolute', top: 0, left: 0, width: HEAD, height: HEAD, borderRadius: HEAD / 2 },
  tail: {
    position: 'absolute',
    left: (PIN_WIDTH - TAIL) / 2,
    // The turned square's lower corner is the pin's tip.
    top: PIN_HEIGHT - TAIL / 2 - (TAIL * Math.SQRT2) / 2,
    width: TAIL,
    height: TAIL,
    transform: [{ rotate: '45deg' }],
  },
  face: {
    position: 'absolute',
    left: (HEAD - RING) / 2,
    top: (HEAD - RING) / 2,
    width: RING,
    height: RING,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringBox: { position: 'absolute', left: 0, top: 0, width: RING, height: RING },
  ring: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: RING,
    height: RING,
    borderRadius: RING / 2,
    borderWidth: RING_WIDTH,
  },
  half: { position: 'absolute', top: 0, width: RING / 2, height: RING, overflow: 'hidden' },
  left: { left: 0 },
  right: { left: RING / 2 },
  /** Lines a full-size child up with the ring from inside the right half. */
  fromRight: { left: -RING / 2 },
  cap: {
    position: 'absolute',
    top: 0,
    left: (RING - RING_WIDTH) / 2,
    width: RING_WIDTH,
    height: RING_WIDTH,
    borderRadius: RING_WIDTH / 2,
  },
  words: { alignItems: 'center' },
  small: { fontFamily: fonts.bodySemibold, fontSize: 10, lineHeight: 12, color: palette.ink },
  time: {
    fontFamily: fonts.bodySemibold,
    fontSize: 12,
    lineHeight: 14,
    letterSpacing: -0.2,
    color: palette.ink,
    fontVariant: ['tabular-nums'],
  },
  // 26 pt so a 12 pt dot can still be tapped.
  dotHit: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center' },
});
