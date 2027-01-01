import { inMapArea, isWholeCity } from '@/src/engines/mapArea';

const AREA = { latitude: 52.36, longitude: 4.9, latitudeDelta: 0.01, longitudeDelta: 0.006 };
const at = (id: string, lat: number, lng: number, seat?: { lat: number; lng: number }) => ({
  terrace: { id, lat, lng, seat },
});

test('keeps what is above the bottom sheet, in the order given', () => {
  const items = [
    at('top', 52.3649, 4.9),
    at('behind the sheet', 52.3605, 4.9),
    at('just above the sheet', 52.3611, 4.902),
    at('left of the map', 52.364, 4.896),
    at('north of the map', 52.3651, 4.9),
  ];
  expect(inMapArea(items, AREA).map((x) => x.terrace.id)).toEqual(['top', 'just above the sheet']);
});

test('goes by where the tables are, like the pins', () => {
  const inside = { lat: 52.364, lng: 4.9 };
  const outside = { lat: 52.35, lng: 4.9 };
  expect(inMapArea([at('a', outside.lat, outside.lng, inside)], AREA)).toHaveLength(1);
  expect(inMapArea([at('b', inside.lat, inside.lng, outside)], AREA)).toHaveLength(0);
});

test('zoomed out means the whole city', () => {
  expect(isWholeCity(AREA)).toBe(false);
  expect(isWholeCity({ ...AREA, latitudeDelta: 0.05 })).toBe(true);
});
