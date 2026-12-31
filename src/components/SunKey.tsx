/** What the three sun colours mean. Sits on the map, always open. */
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useStrings } from '@/src/i18n/useStrings';
import { fonts, fontSizes, palette, radii, spacing } from '@/src/theme/tokens';

/** Clears the filter chips above it. */
const TOP_OFFSET_BELOW_INSET = 72;

export function SunKey() {
  const t = useStrings();
  const insets = useSafeAreaInsets();
  const rows = [
    { label: t.keySun, fill: palette.sun, edge: palette.sunEdge },
    { label: t.keyPart, fill: palette.sunPart, edge: palette.sunPartEdge },
    { label: t.keyShade, fill: palette.shade, edge: palette.shadeEdge },
  ];
  return (
    <View
      style={[
        styles.card,
        { left: insets.left + spacing.md, top: insets.top + TOP_OFFSET_BELOW_INSET },
      ]}
      pointerEvents="none"
    >
      {rows.map((r) => (
        <View key={r.label} style={styles.row}>
          <View style={[styles.dot, { backgroundColor: r.fill, borderColor: r.edge }]} />
          <Text style={styles.label}>{r.label}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    position: 'absolute',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: palette.mist,
    backgroundColor: palette.white,
    shadowColor: palette.ink,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 5,
    elevation: 4,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm - 2 },
  dot: { width: 12, height: 12, borderRadius: 6, borderWidth: 1 },
  label: { fontFamily: fonts.bodyMedium, fontSize: fontSizes.sm, color: palette.ink },
});
