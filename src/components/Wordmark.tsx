/**
 * The name, with the setting sun of the app icon as its O: a sun three
 * quarters above the horizon, and two shorter lines of reflection under it.
 *
 * Plain Views, no SVG (see SunClockPin for why).
 */
import { StyleSheet, Text, View } from 'react-native';

import { fonts, palette } from '@/src/theme/tokens';

interface WordmarkProps {
  /** Font size of the letters. The sun is sized to their capital height. */
  size?: number;
  color?: string;
  /** Colour of the sun. */
  sun?: string;
}

export function Wordmark({ size = 30, color = palette.ink, sun = palette.dusk }: WordmarkProps) {
  // Archivo's capitals are 0.686 em high; the sun is as wide as its O.
  const high = Math.round(size * 0.686);
  const wide = Math.round(size * 0.88);
  const line = Math.max(2, Math.round(size * 0.05));
  const gap = Math.max(2, Math.round(size * 0.06));
  const letters = { fontFamily: fonts.headline, fontSize: size, lineHeight: Math.round(size * 1.1), color };
  const reflection = (share: number, index: number) => (
    <View
      style={{
        position: 'absolute',
        top: high + gap + index * (line + gap),
        left: (wide * (1 - share)) / 2,
        width: wide * share,
        height: line,
        borderRadius: line / 2,
        backgroundColor: sun,
      }}
    />
  );
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel="Zonnie"
      // Room for the reflection, which hangs below the line the letters sit on.
      style={[styles.row, { paddingBottom: 3 * (line + gap) }]}
    >
      <Text allowFontScaling={false} style={letters}>
        Z
      </Text>
      <View style={{ width: wide, height: high, marginHorizontal: Math.round(size * 0.04) }}>
        <View style={{ width: wide, height: high, overflow: 'hidden' }}>
          <View style={{ width: wide, height: wide, borderRadius: wide / 2, backgroundColor: sun }} />
        </View>
        {reflection(1, 0)}
        {reflection(0.66, 1)}
        {reflection(0.36, 2)}
      </View>
      <Text allowFontScaling={false} style={letters}>
        NNIE
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'baseline' },
});
