/** Splits the ranked list into: in the sun, sun comes next, no more sun. */
import type { SunOutlook } from '@/src/engines/sunDay';

export type ListEntry<T> =
  | { type: 'header'; key: 'now' | 'next' | 'none'; count: number }
  | { type: 'row'; look: 'now' | 'next'; item: T };

/** `items` must come in compareByLongestSun order. */
export function toSections<T extends { sun: SunOutlook }>(items: readonly T[]): ListEntry<T>[] {
  if (items.length === 0) return [];
  const now = items.filter((x) => x.sun.now === 'sun');
  const next = items.filter((x) => x.sun.now !== 'sun' && x.sun.next != null);
  const none = items.filter((x) => x.sun.now !== 'sun' && x.sun.next == null);
  const out: ListEntry<T>[] = [{ type: 'header', key: 'now', count: now.length }];
  for (const item of now) out.push({ type: 'row', look: 'now', item });
  if (next.length > 0) {
    out.push({ type: 'header', key: 'next', count: next.length });
    for (const item of next) out.push({ type: 'row', look: 'next', item });
  }
  if (none.length > 0) {
    out.push({ type: 'header', key: 'none', count: none.length });
    for (const item of none) out.push({ type: 'row', look: 'now', item });
  }
  return out;
}

/** For orders that aren't about time (nearest, hidden gems): one plain list. */
export function toSingleList<T extends { sun: SunOutlook }>(items: readonly T[]): ListEntry<T>[] {
  if (items.length === 0) return [];
  const count = items.filter((x) => x.sun.now === 'sun').length;
  return [
    { type: 'header', key: 'now', count },
    ...items.map((item) => ({ type: 'row' as const, look: 'now' as const, item })),
  ];
}
