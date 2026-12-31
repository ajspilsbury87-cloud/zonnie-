/** Where to go when the sun leaves, or hasn't come: a terrace close by that has it. */
import { haversineM } from '@/src/engines/handoff';
import { readSunDay, type SunDay } from '@/src/engines/sunDay';
import type { Terrace } from '@/src/engines/types';

export const NEARBY_M = 500;
/** Shorter than half an hour of sun isn't worth walking to. */
const MIN_STEPS = 2;
/** Every 100 m further away must buy another 15 minutes of sun. */
const METRES_PER_STEP = 100;

export interface NearbySun {
  terrace: Terrace;
  day: SunDay;
  metres: number;
}

/** The best terrace within NEARBY_M with sun at `step`: long sun, short walk. */
export function findNearbySun(
  origin: Terrace,
  step: number,
  terraces: readonly Terrace[],
  dayOf: (terrace: Terrace) => SunDay,
): NearbySun | null {
  const from = origin.seat ?? origin;
  let best: NearbySun | null = null;
  let bestValue = -Infinity;
  for (const terrace of terraces) {
    if (terrace.id === origin.id) continue;
    const spot = terrace.seat ?? terrace;
    const metres = haversineM(from.lat, from.lng, spot.lat, spot.lng);
    if (metres > NEARBY_M) continue;
    const day = dayOf(terrace);
    const sun = readSunDay(day, step);
    if (sun.now !== 'sun' || sun.until - step < MIN_STEPS) continue;
    const value = sun.until - metres / METRES_PER_STEP;
    if (value > bestValue) {
      best = { terrace, day, metres };
      bestValue = value;
    }
  }
  return best;
}
