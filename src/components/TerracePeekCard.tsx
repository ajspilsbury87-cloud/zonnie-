/**
 * Compact "peek card" shown when a map pin is tapped (AllTrails pattern).
 *
 * Floats over the bottom of the map while the map stays visible and
 * interactive behind it — the user can compare pins without committing to
 * the full detail sheet. Tapping the card promotes the selection to the
 * full TerraceDetailSheet (`expand()`); tapping ✕ or the map background
 * dismisses it (`clear()` — the map-background part lives in ZonnieMap).
 *
 * Contents: name and area, "Sun until 15:15" as the headline, and the day bar.
 *
 * Perf notes (this app has burned itself on JS-thread saturation before):
 *   - Mounted only while a peek is active — zero cost otherwise.
 *   - The sun day is the one the map already worked out (sunDayCache).
 *   - The slide-up uses reanimated shared values + withTiming (same
 *     pattern as LandingPage), so the animation runs on the UI thread —
 *     no per-frame JS work.
 */

import { useCallback, useEffect, useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { TERRACES } from '@/src/data/terraces';
import type { Terrace } from '@/src/engines/types';
import { DayBar } from '@/src/components/DayBar';
import { useTerraceSun } from '@/src/hooks/useTerraceSun';
import { haptics } from '@/src/lib/haptics';
import { sunLine } from '@/src/lib/sunText';
import { useSelectionStore } from '@/src/store/selectionStore';
import { useStrings } from '@/src/i18n/useStrings';
import {
  fonts,
  fontSizes,
  palette,
  radii,
  spacing,
} from '@/src/theme/tokens';

export function TerracePeekCard() {
  const selectedId = useSelectionStore((s) => s.selectedId);
  const stage = useSelectionStore((s) => s.stage);

  const terrace = useMemo(() => {
    if (selectedId == null) return null;
    return TERRACES.find((t) => t.id === selectedId) ?? null;
  }, [selectedId]);

  if (stage !== 'peek' || terrace == null) return null;

  // Key by terrace id so switching pins remounts the card body and
  // replays the slide-up — the card visibly "arrives" for the new pin.
  return <PeekCardBody key={terrace.id} terrace={terrace} />;
}

function PeekCardBody({ terrace }: { terrace: Terrace }) {
  const t = useStrings();
  const insets = useSafeAreaInsets();
  const expand = useSelectionStore((s) => s.expand);
  const clear = useSelectionStore((s) => s.clear);
  const outlook = useTerraceSun(terrace);

  const handleExpand = useCallback(() => {
    haptics.light();
    expand();
  }, [expand]);

  const handleDismiss = useCallback(() => {
    haptics.light();
    clear();
  }, [clear]);

  // Slide-up + fade on mount. Shared values animate on the UI thread;
  // the body remounts per terrace (keyed above), so mount-once is enough.
  const translateY = useSharedValue(32);
  const opacity = useSharedValue(0);
  useEffect(() => {
    translateY.value = withTiming(0, {
      duration: 260,
      easing: Easing.out(Easing.cubic),
    });
    opacity.value = withTiming(1, {
      duration: 200,
      easing: Easing.out(Easing.quad),
    });
  }, [translateY, opacity]);
  /**
   * Swipe affordance mirroring how the sheets are driven: swipe UP
   * promotes to the full sheet, swipe DOWN dismisses. RNGH auto-
   * workletizes the callbacks when reanimated is installed, so the
   * card tracks the finger on the UI thread; only the terminal
   * expand/dismiss hops back to JS (runOnJS), once per gesture.
   * Taps still hit the Pressable — Pan only activates after ~10 dp
   * of movement.
   */
  const dragY = useSharedValue(0);
  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .onUpdate((e) => {
          // Follow the finger: damped upward (the card resists, hinting
          // "release to expand"), freer downward toward dismissal.
          dragY.value =
            e.translationY < 0
              ? e.translationY / 3
              : Math.min(e.translationY, 96);
        })
        .onEnd((e) => {
          if (e.translationY < -28 || e.velocityY < -600) {
            runOnJS(handleExpand)();
          } else if (e.translationY > 56 || e.velocityY > 600) {
            runOnJS(handleDismiss)();
          } else {
            // Not far/fast enough either way — spring the card home.
            dragY.value = withTiming(0, {
              duration: 180,
              easing: Easing.out(Easing.quad),
            });
          }
        }),
    [dragY, handleExpand, handleDismiss],
  );

  const cardStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value + dragY.value }],
  }));

  const headline = outlook ? sunLine(outlook.sun, t) : '';

  return (
    <GestureDetector gesture={panGesture}>
      <Animated.View
        style={[styles.wrap, { bottom: insets.bottom + spacing.lg }, cardStyle]}
        pointerEvents="box-none"
      >
        <Pressable
          onPress={handleExpand}
          style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
          accessibilityRole="button"
          accessibilityLabel={`${terrace.name}. ${headline}`}
          accessibilityHint={t.peekOpenA11y}
        >
          {/* Grabber — signals the card is draggable, same visual language
              as the bottom sheets' handle. */}
          <View style={styles.grabber} />
          <View style={styles.row}>
            <View style={styles.textCol}>
              <Text style={styles.subtitle} numberOfLines={1}>
                <Text style={styles.name}>{terrace.name}</Text> · {terrace.area}
              </Text>
              <Text style={styles.headline} numberOfLines={1} adjustsFontSizeToFit>
                {headline}
              </Text>
            </View>
            <Pressable
              onPress={handleDismiss}
              hitSlop={8}
              style={({ pressed }) => [styles.closeBtn, pressed && styles.closeBtnPressed]}
              accessibilityRole="button"
              accessibilityLabel={t.peekDismissA11y}
            >
              <Text style={styles.closeGlyph}>✕</Text>
            </Pressable>
          </View>
          {outlook ? (
            <View style={styles.bar}>
              <DayBar
                day={outlook.day}
                from={outlook.range.from}
                to={outlook.range.to}
                at={outlook.sun.at}
                height={12}
              />
            </View>
          ) : null}
        </Pressable>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  // Full-width anchor strip; box-none so map taps beside the card pass
  // through. The card itself captures its own touches.
  wrap: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    // `bottom` set inline — needs the safe-area inset.
  },
  card: {
    backgroundColor: palette.white,
    borderRadius: radii.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    paddingLeft: spacing.lg,
    paddingRight: spacing.md,
    // Same floating treatment as the home/locate buttons so the card
    // reads as sitting above both the map and the MainSheet handle.
    shadowColor: palette.ink,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.22,
    shadowRadius: 10,
    elevation: 6,
  },
  cardPressed: {
    opacity: 0.85,
  },
  // Mirrors the bottom sheets' handle indicator so "you can drag this"
  // reads instantly. Centered above the content row.
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: radii.pill,
    backgroundColor: palette.mistDeep,
    marginBottom: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  textCol: {
    flex: 1,
    minWidth: 0,
  },
  name: {
    fontFamily: fonts.bodySemibold,
    color: palette.ink,
  },
  subtitle: {
    fontFamily: fonts.body,
    fontSize: fontSizes.md,
    color: palette.inkSoft,
  },
  headline: {
    fontFamily: fonts.displayBold,
    fontSize: fontSizes.xxl,
    lineHeight: 34,
    color: palette.ink,
    marginTop: 2,
  },
  bar: { marginTop: spacing.sm, marginRight: spacing.xs },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: palette.sandDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnPressed: {
    opacity: 0.65,
  },
  closeGlyph: {
    fontSize: 13,
    lineHeight: 16,
    color: palette.inkSoft,
  },
});
