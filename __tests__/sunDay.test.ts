import { getBuildingsForTerrace } from '@/src/data/buildings';
import { TERRACES } from '@/src/data/terraces';
import { getTreesForTerrace } from '@/src/data/trees';
import {
  coverageAlongPath,
  deciduousOpacity,
  shadowCoverage,
  treeShadowCoverage,
} from '@/src/engines/shadow';
import {
  clearSunDay,
  compareByLongestSun,
  daylightRange,
  dayStretches,
  overcastHours,
  readSunDay,
  stepTime,
  STEPS_PER_DAY,
  sunPath,
  withForecast,
} from '@/src/engines/sunDay';
import type { Weather } from '@/src/engines/types';
import { useTimeStore, visitStep } from '@/src/store/timeStore';

jest.mock('@react-native-async-storage/async-storage', () => ({}));

/** A day that is `pattern` from `from` on, with the sun down around it. */
function day(from: number, pattern: string): string {
  return '_'.repeat(from) + pattern + '_'.repeat(STEPS_PER_DAY - from - pattern.length);
}
const at = (h: number, m = 0) => h * 4 + m / 15;

describe('coverageAlongPath', () => {
  test.each(['2027-01-04', '2027-04-22', '2027-06-19'])(
    'matches the single-moment engine on real terraces, %s',
    (date) => {
      const { path } = sunPath(date);
      const leaves = deciduousOpacity(date);
      for (const t of TERRACES.filter((_, i) => i % 60 === 0)) {
        const spot = t.seat ?? t;
        const buildings = getBuildingsForTerrace(t.id);
        const trees = getTreesForTerrace(t.id);
        const fast = coverageAlongPath(spot, buildings, trees, path, leaves, t.seat != null);
        path.forEach((s, i) => {
          const exact = Math.max(
            shadowCoverage(spot, buildings, s.altitude, s.azimuth, t.seat != null),
            treeShadowCoverage(spot, trees, s.altitude, s.azimuth, leaves),
          );
          expect(fast[i]).toBeCloseTo(exact, 9);
        });
      }
    },
  );
});

describe('clearSunDay', () => {
  test('an open spot has sun from sunrise to sunset', () => {
    const open = clearSunDay({ lat: 52.3676, lng: 4.9041 }, '2027-06-19', [], []);
    expect(open).toHaveLength(STEPS_PER_DAY);
    expect(open).toMatch(/^_+S+_+$/);
    const sun = readSunDay(open, at(13));
    expect(sun.now).toBe('sun');
    expect(sun.untilSunset).toBe(true);
  });

  test('stays 96 steps on the days the clocks change', () => {
    for (const d of ['2027-03-28', '2027-10-31']) {
      expect(clearSunDay({ lat: 52.3676, lng: 4.9041 }, d, [], [])).toHaveLength(STEPS_PER_DAY);
    }
  });
});

describe('readSunDay', () => {
  // Sun 12:00–14:15, part shade to 15:00, shade to 16:00, sun to 17:00 (sunset).
  const d = day(at(12), 'S'.repeat(9) + 'b'.repeat(3) + '.'.repeat(4) + 'S'.repeat(4));

  test('in the sun: until when, then what', () => {
    const sun = readSunDay(d, at(13));
    expect(sun).toMatchObject({ now: 'sun', until: at(14, 15), partUntil: at(15), untilSunset: false });
    expect(sun.next).toEqual({ from: at(16), until: at(17), untilSunset: true });
  });

  test('part shade and shade: when the sun comes', () => {
    expect(readSunDay(d, at(14, 30))).toMatchObject({ now: 'part', until: at(15), partUntil: null });
    expect(readSunDay(d, at(15)).next?.from).toBe(at(16));
  });

  test('the last stretch runs to sunset; after it there is nothing', () => {
    expect(readSunDay(d, at(16, 45))).toMatchObject({ now: 'sun', untilSunset: true, next: null });
    expect(readSunDay(d, at(18))).toMatchObject({ now: 'down', next: null, untilSunset: false });
  });

  test('before sunrise it points at the first sun', () => {
    expect(readSunDay(d, at(6)).next?.from).toBe(at(12));
  });
});

describe('forecast', () => {
  const clear: Weather = { cloudCover: 0, temp: 20, directRadiation: 700 };
  const grey: Weather = { cloudCover: 100, temp: 12, directRadiation: 5 };
  const hourly = Array.from({ length: 24 }, (_, h) => (h >= 14 && h < 16 ? grey : clear));

  test('an overcast hour is never shown as sun', () => {
    const overcast = overcastHours('2027-06-19', hourly);
    expect(overcast[13]).toBe('0');
    expect(overcast[14]).toBe('1');
    expect(overcast[16]).toBe('0');
    const d = withForecast(day(at(12), 'S'.repeat(24)), overcast);
    const sun = readSunDay(d, at(13));
    expect(sun).toMatchObject({ until: at(14), next: { from: at(16) } });
    expect(readSunDay(d, at(14)).now).toBe('overcast');
  });

  test('without radiation figures, only near-total cloud counts', () => {
    const cloudy = Array.from({ length: 24 }, () => ({ cloudCover: 85, temp: 15 }));
    const total = Array.from({ length: 24 }, () => ({ cloudCover: 100, temp: 15 }));
    expect(overcastHours('2027-06-19', cloudy)[13]).toBe('0');
    expect(overcastHours('2027-06-19', total)[13]).toBe('1');
  });

  test('no forecast leaves the day as it is', () => {
    const d = day(at(12), 'SSSS');
    expect(withForecast(d, overcastHours('2027-06-19', undefined))).toBe(d);
  });
});

test('longest sun first, then whoever gets it next, then the rest', () => {
  const make = (id: string, d: string, score = 0.5) => ({ id, score, sun: readSunDay(d, at(13)) });
  const list = [
    make('never', day(at(8), '.'.repeat(40)), 0.9),
    make('later', day(at(8), '.'.repeat(32) + 'SSSS')),
    make('short', day(at(8), 'S'.repeat(24) + '.'.repeat(16)), 0.9),
    make('soon', day(at(8), '.'.repeat(24) + 'SSSS' + '.'.repeat(12))),
    make('long', day(at(8), 'S'.repeat(36) + '....'), 0.4),
    make('long, better', day(at(8), 'S'.repeat(36) + '....'), 0.6),
  ];
  expect([...list].sort(compareByLongestSun).map((x) => x.id)).toEqual([
    'long, better', 'long', 'short', 'soon', 'later', 'never',
  ]);
});

test('day bar covers whole hours of daylight and adds up', () => {
  const { from, to } = daylightRange('2027-01-04');
  // The sun is up at 08:50 but only clears the horizon after 09:00.
  expect(stepTime(from)).toBe('09:00');
  expect(stepTime(to)).toBe('17:00');
  const parts = dayStretches(day(at(10), 'SSbb..SS'), from, to);
  expect(parts.reduce((n, p) => n + p.steps, 0)).toBe(to - from);
  expect(parts.map((p) => p.kind)).toEqual(['shade', 'sun', 'part', 'shade', 'sun', 'shade']);
});

describe('the moment shown', () => {
  const store = () => useTimeStore.getState();
  const clock = (time: string) => jest.setSystemTime(new Date(`2027-06-19T${time}:00+02:00`));
  const step = () => visitStep(store().live, store().fromHour);

  beforeEach(() => {
    jest.useFakeTimers();
    clock('13:40');
    store().resetToNow();
  });
  afterEach(() => jest.useRealTimers());

  test('follows the clock until another time is picked', () => {
    expect(step()).toBe(at(13, 30));
    clock('14:20');
    store().followClock();
    expect(store()).toMatchObject({ live: true, fromHour: 14, toHour: 16 });
    expect(step()).toBe(at(14, 15));
  });

  test('a picked hour stays put, also one that has passed or is under way', () => {
    store().setRange(12, 14); // the window includes 13:40, but 12:00 was asked for
    expect(store().live).toBe(false);
    expect(step()).toBe(at(12));
    clock('15:00');
    store().followClock();
    expect(step()).toBe(at(12));
  });

  test('picking the current hour, or Now, goes back to following', () => {
    store().setRange(18, 20);
    store().setRange(13, 15);
    expect(store().live).toBe(true);
    store().setRange(18, 20);
    store().resetToNow();
    expect(step()).toBe(at(13, 30));
  });

  test('another day starts at its afternoon, and is never now', () => {
    store().setDateOffset(2);
    expect(store().live).toBe(false);
    expect(step()).toBe(at(13));
    store().setRange(13, 15);
    expect(store().live).toBe(false);
    store().setDateOffset(0);
    expect(store().live).toBe(true);
  });
});
