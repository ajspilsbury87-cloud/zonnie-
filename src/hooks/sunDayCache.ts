/**
 * Cached 15-minute sun days per terrace. Like scoreCache.ts: no React or store
 * imports, shared by every caller. The clear-sky day is what costs time, so it
 * is kept per terrace and date; the forecast is laid over it on read.
 */
import { getBuildingsForTerrace } from '@/src/data/buildings';
import { getTreesForTerrace } from '@/src/data/trees';
import { clearSunDay, overcastHours, withForecast, type SunDay } from '@/src/engines/sunDay';
import type { Terrace, Weather } from '@/src/engines/types';

/** Dates kept: today, and a few the user flips between. */
const MAX_DATES = 4;
const DAYS = new Map<string, Map<number, SunDay>>();

export function cachedSunDay(
  terrace: Pick<Terrace, 'id' | 'lat' | 'lng' | 'seat'>,
  dateStr: string,
  overcast: string,
): SunDay {
  let days = DAYS.get(dateStr);
  if (!days) {
    if (DAYS.size >= MAX_DATES) DAYS.delete(DAYS.keys().next().value!);
    days = new Map();
    DAYS.set(dateStr, days);
  }
  let day = days.get(terrace.id);
  if (day == null) {
    day = clearSunDay(
      terrace,
      dateStr,
      getBuildingsForTerrace(terrace.id),
      getTreesForTerrace(terrace.id),
    );
    days.set(terrace.id, day);
  }
  return withForecast(day, overcast);
}

const OVERCAST = new WeakMap<readonly Weather[], string>();

/** `overcastHours`, remembered per forecast array. */
export function cachedOvercast(dateStr: string, hourly: readonly Weather[] | undefined): string {
  if (!hourly) return overcastHours(dateStr, undefined);
  let out = OVERCAST.get(hourly);
  if (out == null) {
    out = overcastHours(dateStr, hourly);
    OVERCAST.set(hourly, out);
  }
  return out;
}

/** Terraces worked out per slice while warming up; a few ms on a phone. */
const WARM_SLICE = 60;

/**
 * Work out a day for every terrace ahead of need, a slice at a time so taps
 * still get through. Returns a function that stops it.
 */
export function warmSunDays(terraces: readonly Terrace[], dateStr: string): () => void {
  let i = 0;
  let timer: ReturnType<typeof setTimeout>;
  const slice = () => {
    for (const end = Math.min(i + WARM_SLICE, terraces.length); i < end; i++) {
      cachedSunDay(terraces[i]!, dateStr, '');
    }
    if (i < terraces.length) timer = setTimeout(slice, 0);
  };
  timer = setTimeout(slice, 0);
  return () => clearTimeout(timer);
}
