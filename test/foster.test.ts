import { describe, expect, it } from 'vitest';
import { adoptDue, ADOPT_AGAIN, keepDays, keepLabel, keepSoon } from '../src/lib/foster';
import { needsHelp } from '../src/lib/needs';
import { digestText, keepingSoon } from '../src/lib/digest';
import type { PetCase } from '../src/lib/types';

const NOW = Date.parse('2026-12-09T15:00:00');
const TODAY = '2026-12-09';
let n = 0;
const c = (o: Partial<PetCase> = {}): PetCase =>
  ({ id: `f${n++}`, kind: 'F', st: 'A', sp: 'D', date: '2026-11-01', state: 'Buenos Aires', lat: null, lng: null, v: 1, t: NOW, exp: NOW, mine: 0, watch: 0, src: 'peer', rx: 0, keep: null, adopt: null, ...o }) as PetCase;

describe('foster helpers', () => {
  it('days left and labels', () => {
    expect(keepDays(c({ keep: '2026-12-12' }), TODAY)).toBe(3);
    expect(keepDays(c({ kind: 'L', keep: '2026-12-12' }), TODAY)).toBe(null);
    expect(keepLabel(c({ keep: '2026-12-12' }), TODAY)).toBe('Tránsito hasta el 12/12 (quedan 3 días)');
    expect(keepLabel(c({ keep: '2026-12-10' }), TODAY)).toBe('Tránsito hasta el 10/12 (queda 1 día)');
    expect(keepLabel(c({ keep: '2026-12-31' }), TODAY)).toBe('Tránsito hasta el 31/12');
    expect(keepLabel(c({ keep: TODAY }), TODAY)).toBe('Tránsito hasta hoy');
    expect(keepLabel(c({ keep: '2026-12-02' }), TODAY)).toBe('Tránsito vencido el 2/12');
    expect(keepLabel(c(), TODAY)).toBe(null);
  });

  it('soon: within a week or past, open cases only', () => {
    expect(keepSoon(c({ keep: '2026-12-16' }), TODAY)).toBe(true);
    expect(keepSoon(c({ keep: '2026-12-17' }), TODAY)).toBe(false);
    expect(keepSoon(c({ keep: '2026-12-01' }), TODAY)).toBe(true);
    expect(keepSoon(c({ keep: '2026-12-12', st: 'R' }), TODAY)).toBe(false);
  });

  it('asks "¿Busca hogar?" on my open found cases a month old, not flagged, not declined lately', () => {
    const mine = c({ mine: 1, src: 'me', date: '2026-11-01' });
    expect(adoptDue(mine, {}, TODAY, NOW)).toBe(true);
    expect(adoptDue({ ...mine, date: '2026-11-20' }, {}, TODAY, NOW)).toBe(false); // too soon
    expect(adoptDue({ ...mine, adopt: 1 }, {}, TODAY, NOW)).toBe(false);
    expect(adoptDue({ ...mine, kind: 'L' }, {}, TODAY, NOW)).toBe(false);
    expect(adoptDue(c({ date: '2026-11-01' }), {}, TODAY, NOW)).toBe(false); // not mine
    expect(adoptDue(mine, { [mine.id]: NOW - 1000 }, TODAY, NOW)).toBe(false);
    expect(adoptDue(mine, { [mine.id]: NOW - ADOPT_AGAIN }, TODAY, NOW)).toBe(true);
  });

  it('feeds the volunteer queue and the digest', () => {
    const soon = c({ keep: '2026-12-11' }), home = c({ adopt: 1 }), calm = c();
    const r = needsHelp([calm, home, soon], [], { area: null, checked: {}, track: {}, min: 80, now: NOW });
    expect(r.map((x) => [x.c.id, x.why])).toEqual([
      [soon.id, ['Tránsito hasta el 11/12 (quedan 2 días)']],
      [home.id, ['Busca hogar']],
    ]);
    expect(keepingSoon([soon, home, c({ keep: '2026-12-11', mine: 1 })], null, NOW)).toBe(1);
    expect(digestText(0, 0, 2)).toBe('2 tránsitos por vencer');
  });
});
