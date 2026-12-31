/**
 * Decides which terraces get a full pin with a time on it and which stay a dot,
 * so pins never cover each other. Pure: positions are worked out from the map
 * region and the map's size on screen.
 */
import type { SunOutlook } from '@/src/engines/sunDay';

/** Size of the pin on screen, tip included. */
export const PIN_WIDTH = 56;
export const PIN_HEIGHT = 67;

/** Fewer sunny terraces in view than this, and the next ones get a pin too. */
const FEW_SUNNY = 4;
const MAX_COMING = 4;
/** With few sunny terraces, sun that ends within this gives way to sun to come. */
const ABOUT_TO_END_STEPS = 2;

export interface PinCandidate {
  id: number;
  lat: number;
  lng: number;
  sun: SunOutlook;
}

interface Region {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

/**
 * Ids of the terraces that get a full pin; the rest are dots.
 *
 * `size.clear` is the height above the bottom sheet. Whether there is little
 * sun around is judged on that part: sun behind the sheet helps nobody.
 */
export function choosePins(
  items: readonly PinCandidate[],
  region: Region,
  size: { width: number; height: number; clear: number },
  selectedId: number | null,
): Set<number> {
  const place = (p: PinCandidate) => ({
    x: ((p.lng - region.longitude) / region.longitudeDelta + 0.5) * size.width,
    y: (0.5 - (p.lat - region.latitude) / region.latitudeDelta) * size.height,
  });
  const isClear = ({ x, y }: { x: number; y: number }) =>
    x >= 0 && x <= size.width && y >= 0 && y <= size.clear;
  const few =
    items.filter((p) => p.sun.now === 'sun' && isClear(place(p))).length < FEW_SUNNY;

  const rank = (p: PinCandidate) => {
    if (p.id === selectedId) return 0;
    if (p.sun.now !== 'sun') return 2;
    return few && p.sun.until - p.sun.at < ABOUT_TO_END_STEPS ? 3 : 1;
  };
  const order = [...items].sort((a, b) => {
    const byRank = rank(a) - rank(b);
    if (byRank !== 0) return byRank;
    if (a.sun.now === 'sun' && b.sun.now === 'sun') return b.sun.until - a.sun.until;
    return (a.sun.next?.from ?? Infinity) - (b.sun.next?.from ?? Infinity) || 0;
  });

  const pins = new Set<number>();
  const used: { x: number; y: number }[] = [];
  // Counted apart, so pins behind the sheet don't use up the visible ones.
  const coming = { clear: 0, behind: 0 };
  for (const p of order) {
    const at = place(p);
    const part = isClear(at) ? 'clear' : 'behind';
    const isNext =
      few && p.sun.now !== 'sun' && p.sun.next != null && coming[part] < MAX_COMING;
    const free = !used.some(
      (u) => Math.abs(u.x - at.x) < PIN_WIDTH + 2 && Math.abs(u.y - at.y) < PIN_HEIGHT + 2,
    );
    if (p.id === selectedId || (free && (p.sun.now === 'sun' || isNext))) {
      if (isNext) coming[part]++;
      pins.add(p.id);
      used.push(at);
    }
  }
  return pins;
}
