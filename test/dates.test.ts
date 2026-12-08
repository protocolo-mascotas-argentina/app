import { describe, expect, it } from 'vitest';
import { agoText, longDate } from '../src/lib/vocab';
import { today } from '../src/lib/geo';

describe('event date shown in full', () => {
  it('spells the day out, weekday included', () => {
    expect(longDate('2026-12-06')).toBe('domingo 6 de diciembre de 2026');
    expect(longDate('2026-01-01')).toBe('jueves 1 de enero de 2026');
    expect(longDate('2024-02-29')).toBe('jueves 29 de febrero de 2024');
  });

  it('says how long ago', () => {
    const on = '2026-12-07';
    expect(agoText('2026-12-07', on)).toBe('hoy');
    expect(agoText('2026-12-06', on)).toBe('ayer');
    expect(agoText('2026-12-05', on)).toBe('anteayer');
    expect(agoText('2026-12-02', on)).toBe('hace 5 días');
    expect(agoText('2026-11-23', on)).toBe('hace 2 semanas');
    expect(agoText('2026-10-07', on)).toBe('hace 2 meses');
    expect(agoText('2026-11-07', on)).toBe('hace 4 semanas');
    expect(agoText('2025-12-07', on)).toBe('hace 1 año');
    expect(agoText('2026-12-08', on)).toBe('mañana');
  });

  it('today is the local calendar day, not UTC', () => {
    // 22:30 local on 6 Dec is already 7 Dec in UTC when the phone is west of Greenwich.
    expect(today(new Date(2026, 11, 6, 22, 30))).toBe('2026-12-06');
    expect(today(new Date(2026, 0, 5, 0, 5))).toBe('2026-01-05');
  });
});
