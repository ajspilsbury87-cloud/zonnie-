import { sunTone } from '@/src/lib/sunTone';

const sun = (at: number, until: number, now: 'sun' | 'part' | 'shade' = 'sun') => ({
  now,
  at,
  until,
  untilSunset: false,
});

describe('sunTone', () => {
  it('is amber while more than an hour of sun is left', () => {
    expect(sunTone(sun(48, 53))).toBe('plenty');
    expect(sunTone(sun(48, 80))).toBe('plenty');
  });

  it('turns orange in the last hour', () => {
    expect(sunTone(sun(48, 52))).toBe('hour');
    expect(sunTone(sun(48, 50))).toBe('hour');
  });

  it('turns red in the last quarter of an hour', () => {
    expect(sunTone(sun(48, 49))).toBe('minutes');
  });

  it('has no tone when the terrace is not in the sun', () => {
    expect(sunTone(sun(48, 60, 'part'))).toBeNull();
    expect(sunTone(sun(48, 60, 'shade'))).toBeNull();
  });
});
