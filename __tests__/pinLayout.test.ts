import { toSections } from '@/src/engines/listSections';
import { findNearbySun } from '@/src/engines/nearbySun';
import { choosePins, PIN_HEIGHT, PIN_WIDTH, type PinCandidate } from '@/src/engines/pinLayout';
import { readSunDay, STEPS_PER_DAY } from '@/src/engines/sunDay';
import type { Terrace } from '@/src/engines/types';

const SIZE = { width: 390, height: 844, clear: 340 };
const REGION = { latitude: 52.36, longitude: 4.9, latitudeDelta: 0.00844, longitudeDelta: 0.0039 };
const NOW = 52; // 13:00

/** A day with sun between two steps. */
const sunny = (from: number, to: number) =>
  '.'.repeat(from) + 'S'.repeat(to - from) + '.'.repeat(STEPS_PER_DAY - to);

/** A terrace at a point on the screen: 0.00001° is one point. */
function pin(id: number, x: number, y: number, day: string): PinCandidate {
  return {
    id,
    lat: REGION.latitude + REGION.latitudeDelta / 2 - y * 0.00001,
    lng: REGION.longitude - REGION.longitudeDelta / 2 + x * 0.00001,
    sun: readSunDay(day, NOW),
  };
}

const long = sunny(48, 70);
const short = sunny(48, 60);
const later = sunny(60, 66);
const none = sunny(20, 24);

describe('choosePins', () => {
  test('of two that would overlap, the longer sun gets the pin', () => {
    const pins = choosePins([pin(1, 100, 300, short), pin(2, 130, 320, long)], REGION, SIZE, null);
    expect([...pins]).toEqual([2]);
  });

  test('pins never overlap', () => {
    const items = Array.from({ length: 200 }, (_, i) =>
      pin(i, (i * 37) % 390, (i * 91) % 844, i % 3 ? long : short),
    );
    const chosen = [...choosePins(items, REGION, SIZE, null)].map((id) => ({
      x: (id * 37) % 390,
      y: (id * 91) % 844,
    }));
    expect(chosen.length).toBeGreaterThan(10);
    chosen.forEach((a, i) =>
      chosen.slice(i + 1).forEach((b) => {
        expect(Math.abs(a.x - b.x) >= PIN_WIDTH || Math.abs(a.y - b.y) >= PIN_HEIGHT).toBe(true);
      }),
    );
  });

  test('the selected terrace always has a pin, even in the shade', () => {
    const pins = choosePins([pin(1, 100, 300, long), pin(2, 110, 310, none)], REGION, SIZE, 2);
    expect([...pins]).toEqual([2]);
  });

  test('with plenty of sun, terraces in the shade stay dots', () => {
    const items = [0, 1, 2, 3].map((i) => pin(i, 40 + i * 90, 200, long));
    expect(choosePins([...items, pin(9, 200, 600, later)], REGION, SIZE, null).has(9)).toBe(false);
  });

  test('with little sun, the next ones get a pin', () => {
    const pins = choosePins(
      [pin(1, 100, 200, long), pin(2, 300, 200, later), pin(3, 200, 600, none)],
      REGION, SIZE, null,
    );
    expect(pins).toEqual(new Set([1, 2]));
  });

  test('sun behind the bottom sheet does not count as plenty', () => {
    const behind = [0, 1, 2, 3].map((i) => pin(i, 40 + i * 90, 600, long));
    expect(choosePins([...behind, pin(9, 200, 200, later)], REGION, SIZE, null).has(9)).toBe(true);
  });

  test('with little sun, sun to come beats sun about to end', () => {
    const ending = sunny(48, NOW + 1);
    const pins = choosePins([pin(1, 100, 200, ending), pin(2, 110, 210, later)], REGION, SIZE, null);
    expect([...pins]).toEqual([2]);
  });
});

test('toSections groups the list and counts', () => {
  const items = [long, short, later, none].map((d, id) => ({ id, sun: readSunDay(d, NOW) }));
  expect(
    toSections(items).map((e) => (e.type === 'header' ? `${e.key}:${e.count}` : `${e.look} ${e.item.id}`)),
  ).toEqual(['now:2', 'now 0', 'now 1', 'next:1', 'next 2', 'none:1', 'now 3']);
  expect(toSections(items.slice(2)).map((e) => (e.type === 'header' ? e.count : null))[0]).toBe(0);
  expect(toSections([])).toEqual([]);
});

describe('findNearbySun', () => {
  const place = (id: number, metresNorth: number) =>
    ({ id, name: `T${id}`, lat: 52.36 + metresNorth / 111195, lng: 4.9 }) as Terrace;
  const days: Record<number, string> = { 1: short, 2: long, 3: sunny(48, 80), 4: later };
  const dayOf = (t: Terrace) => days[t.id]!;
  const all = [place(1, 0), place(2, 200), place(3, 900), place(4, 50)];

  test('longest sun within walking distance, at that moment', () => {
    const found = findNearbySun(all[0]!, 60, all.slice(0, 3), dayOf);
    expect(found?.terrace.id).toBe(2);
    expect(Math.round(found!.metres)).toBe(200);
  });

  test('a short walk beats a little more sun', () => {
    const near = place(5, 80);
    days[5] = sunny(48, 69); // 15 minutes less than terrace 2, 120 m closer
    expect(findNearbySun(all[0]!, 60, [all[1]!, near], dayOf)?.terrace.id).toBe(5);
  });

  test('ignores itself, and sun shorter than half an hour', () => {
    expect(findNearbySun(all[0]!, 69, all.slice(0, 2), dayOf)).toBeNull();
    expect(findNearbySun(all[0]!, NOW, [all[0]!], dayOf)).toBeNull();
  });
});
