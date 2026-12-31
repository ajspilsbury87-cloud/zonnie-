import { useEffect, useMemo, useState } from 'react';

import { daylightRange, readSunDay, type SunDay, type SunOutlook } from '@/src/engines/sunDay';
import type { Terrace } from '@/src/engines/types';
import { cachedOvercast, cachedSunDay } from '@/src/hooks/sunDayCache';
import { selectedDateStr, useTimeStore, visitStep } from '@/src/store/timeStore';
import { useWeatherStore } from '@/src/store/weatherStore';

/** The step the app is showing. Moves on by itself as today passes. */
export function useVisitStep(): number {
  const dateOffset = useTimeStore((s) => s.dateOffset);
  const fromHour = useTimeStore((s) => s.fromHour);
  const toHour = useTimeStore((s) => s.toHour);
  const [, setTick] = useState(0);
  const step = visitStep(dateOffset, fromHour, toHour);
  useEffect(() => {
    const timer = setInterval(() => {
      if (visitStep(dateOffset, fromHour, toHour) !== step) setTick((n) => n + 1);
    }, 30_000);
    return () => clearInterval(timer);
  }, [dateOffset, fromHour, toHour, step]);
  return step;
}

export interface TerraceSun {
  day: SunDay;
  sun: SunOutlook;
  dateStr: string;
  overcast: string;
  /** Ends of the day bar, as steps. */
  range: { from: number; to: number };
}

/** One terrace's sun, for the preview card and the terrace page. */
export function useTerraceSun(terrace: Terrace | null): TerraceSun | null {
  const dateOffset = useTimeStore((s) => s.dateOffset);
  const dateStr = selectedDateStr(dateOffset);
  const hourly = useWeatherStore((s) => s.byDate[dateStr]?.data);
  const step = useVisitStep();
  return useMemo(() => {
    if (!terrace) return null;
    const overcast = cachedOvercast(dateStr, hourly);
    const day = cachedSunDay(terrace, dateStr, overcast);
    return { day, sun: readSunDay(day, step), dateStr, overcast, range: daylightRange(dateStr) };
  }, [terrace, dateStr, hourly, step]);
}
