/**
 * A terrace's day in 15-minute steps, and the plain answers read from it:
 * is it in the sun now, until when, and if not, when does the sun come?
 *
 * The sun SCORE can't answer that: it also depends on temperature, wind and
 * season, so a terrace in full sun on a January afternoon scores under 50.
 * This looks only at whether the sun reaches the tables.
 */

import { AMSTERDAM_LAT, AMSTERDAM_LNG, amsterdamLocalToUtc } from '@/src/engines/scoring';
import { coverageAlongPath, deciduousOpacity, type SunSample } from '@/src/engines/shadow';
import { solarPosition } from '@/src/engines/solar';
import type { Building, Terrace, Tree, Weather } from '@/src/engines/types';

/** Steps in a day; step i starts at i / 4 hours, Amsterdam time. */
export const STEPS_PER_DAY = 96;

/**
 * One character per step:
 *   S  sun on the tables
 *   b  part shade (the edge of a shadow, or a bare tree)
 *   .  shade
 *   c  the sun would reach the tables, but the forecast is overcast
 *   _  sun down
 */
export type SunDay = string;

/** Below this the sun is on the horizon, behind anything at street level. */
const MIN_ALTITUDE_DEG = 1;
const SUN_MAX_COVERAGE = 0.3;
const PART_MAX_COVERAGE = 0.7;
/** Less than this share of clear-sky sunshine in an hour counts as overcast. */
const MIN_SUNSHINE = 0.15;
/** Same idea when the forecast has no radiation figure. */
const OVERCAST_CLOUD_PCT = 95;

interface DayPath {
  /** Step number of path[0]. */
  first: number;
  path: SunSample[];
}

const PATHS = new Map<string, DayPath>();

/** The sun's path over Amsterdam. It differs by under 0.1° across the city. */
export function sunPath(dateStr: string): DayPath {
  const hit = PATHS.get(dateStr);
  if (hit) return hit;
  let first = -1;
  const path: SunSample[] = [];
  for (let i = 0; i < STEPS_PER_DAY; i++) {
    const sun = solarPosition(amsterdamLocalToUtc(dateStr, i / 4), AMSTERDAM_LAT, AMSTERDAM_LNG);
    if (sun.altitude <= MIN_ALTITUDE_DEG) {
      if (first >= 0) break;
      continue;
    }
    if (first < 0) first = i;
    path.push({ altitude: sun.altitude, azimuth: sun.azimuth });
  }
  const result = { first: Math.max(0, first), path };
  if (PATHS.size > 20) PATHS.clear();
  PATHS.set(dateStr, result);
  return result;
}

/** The day under a clear sky. */
export function clearSunDay(
  terrace: Pick<Terrace, 'lat' | 'lng' | 'seat'>,
  dateStr: string,
  buildings: Building[],
  trees: Tree[],
): SunDay {
  const { first, path } = sunPath(dateStr);
  const coverage = coverageAlongPath(
    terrace.seat ?? terrace,
    buildings,
    trees,
    path,
    deciduousOpacity(dateStr),
    terrace.seat != null,
  );
  const lit = coverage
    .map((c) => (c < SUN_MAX_COVERAGE ? 'S' : c < PART_MAX_COVERAGE ? 'b' : '.'))
    .join('');
  return '_'.repeat(first) + lit + '_'.repeat(STEPS_PER_DAY - first - lit.length);
}

/** 24 characters, '1' where the forecast has no real sunshine that hour. */
export function overcastHours(
  dateStr: string,
  hourly: readonly (Weather | undefined)[] | undefined,
): string {
  const { first, path } = sunPath(dateStr);
  let out = '';
  for (let h = 0; h < 24; h++) {
    const w = hourly?.[h];
    const altitude = path[h * 4 - first]?.altitude ?? path[h * 4 + 3 - first]?.altitude;
    let overcast = false;
    if (w != null && altitude != null) {
      if (w.directRadiation != null && Number.isFinite(w.directRadiation)) {
        const clearSky = 950 * Math.sin((altitude * Math.PI) / 180);
        overcast = w.directRadiation / clearSky < MIN_SUNSHINE;
      } else {
        overcast = w.cloudCover >= OVERCAST_CLOUD_PCT;
      }
    }
    out += overcast ? '1' : '0';
  }
  return out;
}

/** Apply the forecast to a clear-sky day. */
export function withForecast(day: SunDay, overcast: string): SunDay {
  if (!overcast.includes('1')) return day;
  let out = '';
  for (let i = 0; i < day.length; i++) {
    const c = day[i]!;
    out += (c === 'S' || c === 'b') && overcast[Math.floor(i / 4)] === '1' ? 'c' : c;
  }
  return out;
}

export interface SunOutlook {
  /** What the tables have at the asked moment. */
  now: 'sun' | 'part' | 'shade' | 'overcast' | 'down';
  /** The asked moment, as a step. */
  at: number;
  /** First step where `now` no longer holds. */
  until: number;
  /** True when `now` holds until the sun goes down. */
  untilSunset: boolean;
  /** Step where part shade that follows directly on the sun ends, or null. */
  partUntil: number | null;
  /** The next stretch of sun after this one (or after the shade), or null. */
  next: { from: number; until: number; untilSunset: boolean } | null;
}

const KIND: Record<string, SunOutlook['now']> = {
  S: 'sun',
  b: 'part',
  '.': 'shade',
  c: 'overcast',
  _: 'down',
};

function runEnd(day: SunDay, from: number): number {
  let i = from;
  while (i < day.length && day[i] === day[from]) i++;
  return i;
}

export function readSunDay(day: SunDay, step: number): SunOutlook {
  const at = Math.max(0, Math.min(STEPS_PER_DAY - 1, Math.floor(step)));
  const now = KIND[day[at]!]!;
  const until = runEnd(day, at);
  const after = now === 'sun' ? until : at;
  const from = day.indexOf('S', after);
  const nextUntil = from >= 0 ? runEnd(day, from) : -1;
  return {
    now,
    at,
    until,
    untilSunset: now !== 'down' && (until >= day.length || day[until] === '_'),
    partUntil: now === 'sun' && day[until] === 'b' ? runEnd(day, until) : null,
    next:
      from >= 0
        ? {
            from,
            until: nextUntil,
            untilSunset: nextUntil >= day.length || day[nextUntil] === '_',
          }
        : null,
  };
}

/** "15:15" for a step. */
export function stepTime(step: number): string {
  const h = Math.floor(step / 4);
  return `${String(h).padStart(2, '0')}:${String((step % 4) * 15).padStart(2, '0')}`;
}

/** Coloured stretches of a day between two steps, for the day bar. */
export function dayStretches(
  day: SunDay,
  from: number,
  to: number,
): { kind: 'sun' | 'part' | 'shade'; steps: number }[] {
  const out: { kind: 'sun' | 'part' | 'shade'; steps: number }[] = [];
  for (let i = from; i < to; i++) {
    const kind = day[i] === 'S' ? 'sun' : day[i] === 'b' ? 'part' : 'shade';
    const last = out[out.length - 1];
    if (last?.kind === kind) last.steps++;
    else out.push({ kind, steps: 1 });
  }
  return out;
}

/** Whole hours around daylight, as steps: the ends of the day bar. */
export function daylightRange(dateStr: string): { from: number; to: number } {
  const { first, path } = sunPath(dateStr);
  const last = first + path.length;
  return { from: Math.floor(first / 4) * 4, to: Math.ceil(last / 4) * 4 };
}

/**
 * List order: in the sun first, longest sun on top; then whoever gets sun next,
 * soonest first; then the rest. Ties go to the higher sun score.
 */
export function compareByLongestSun(
  a: { sun: SunOutlook; score: number },
  b: { sun: SunOutlook; score: number },
): number {
  const group = (o: SunOutlook) => (o.now === 'sun' ? 0 : o.next ? 1 : 2);
  const ga = group(a.sun);
  const gb = group(b.sun);
  if (ga !== gb) return ga - gb;
  if (ga === 0 && a.sun.until !== b.sun.until) return b.sun.until - a.sun.until;
  if (ga === 1) {
    const na = a.sun.next!;
    const nb = b.sun.next!;
    if (na.from !== nb.from) return na.from - nb.from;
    if (na.until !== nb.until) return nb.until - na.until;
  }
  return b.score - a.score;
}
