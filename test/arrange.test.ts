import { describe, expect, it } from 'vitest';
import { activeCount, arrange, colorScore, kmLabel, LIST_DEFAULTS, type ListPrefs } from '../src/lib/arrange';
import type { PetCase } from '../src/lib/types';

let n = 0;
const c = (o: Partial<PetCase> = {}): PetCase =>
  ({
    id: `c${n++}`, kind: 'L', st: 'A', sp: 'D', name: null, sex: 'M', size: 3, coat: 1, pat: 'S', colors: ['#000000'],
    breed: null, desc: null, date: '2026-12-01', state: null, city: null, zone: null, lat: null, lng: null, t: 0, ...o,
  }) as PetCase;
const P = (o: Partial<ListPrefs> = {}): ListPrefs => ({ ...LIST_DEFAULTS, ...o });
const ids = (xs: PetCase[]) => xs.map((x) => x.id);

describe('arrange', () => {
  it('defaults to newest first', () => {
    const a = c({ date: '2026-11-01' }), b = c({ date: '2026-12-05' });
    expect(ids(arrange([a, b], P(), null))).toEqual([b.id, a.id]);
  });

  it('puts chosen colours first, main colour above a secondary one', () => {
    const none = c({ colors: ['#FFFFFF'], date: '2026-12-06' });
    const second = c({ colors: ['#FFFFFF', '#000000'] });
    const main = c({ colors: ['#000000', '#FFFFFF'], date: '2026-11-01' });
    expect(ids(arrange([none, second, main], P({ colors: ['#000000'] }), null))).toEqual([main.id, second.id, none.id]);
    expect(colorScore(c({ colors: ['#000000', '#FFFFFF', '#000000'] }), ['#000000'])).toBe(4);
  });

  it('sorts by distance, cases without location last', () => {
    const far = c({ lat: -34.9, lng: -58.4 }), close = c({ lat: -34.61, lng: -58.38 }), nowhere = c();
    const r = arrange([nowhere, far, close], P({ by: 'near' }), { lat: -34.6, lng: -58.38 });
    expect(ids(r)).toEqual([close.id, far.id, nowhere.id]);
  });

  it('sorts by size both ways, unknown size last', () => {
    const s1 = c({ size: 1 }), s5 = c({ size: 5 }), sx = c({ size: null });
    expect(ids(arrange([s5, sx, s1], P({ by: 'size' }), null))).toEqual([s1.id, s5.id, sx.id]);
    expect(ids(arrange([s1, sx, s5], P({ by: 'sizeDesc' }), null))).toEqual([s5.id, s1.id, sx.id]);
  });

  it('filters by size, sex (unknown kept) and period', () => {
    const now = Date.parse('2026-12-07T12:00:00Z');
    const old = c({ date: '2026-10-01' }), fresh = c({ date: '2026-12-05' });
    expect(ids(arrange([old, fresh], P({ days: 7 }), null, now))).toEqual([fresh.id]);
    // Period counts local days: 22:30 local on 7 Dec, 7 days back is 30 Nov even where UTC is already the 8th.
    const late = new Date(2026, 11, 7, 22, 30).getTime();
    const edge = c({ date: '2026-11-30' });
    expect(ids(arrange([edge], P({ days: 7 }), null, late))).toEqual([edge.id]);
    const f = c({ sex: 'F' }), u = c({ sex: 'U' }), m = c({ sex: 'M' });
    expect(ids(arrange([f, u, m], P({ sex: 'F' }), null)).sort()).toEqual([f.id, u.id].sort());
    expect(ids(arrange([c({ size: 2 }), c({ size: null })], P({ sizes: [2] }), null))).toHaveLength(1);
  });

  it('counts active choices and labels distances', () => {
    expect(activeCount(P())).toBe(0);
    expect(activeCount(P({ by: 'near', colors: ['#000000', '#FFFFFF'], days: 7 }))).toBe(3);
    expect(activeCount(P({ hideChecked: true }))).toBe(1);
    expect(kmLabel(0.42)).toBe('a 400 m');
    expect(kmLabel(3.24)).toBe('a 3,2 km');
    expect(kmLabel(41.6)).toBe('a 42 km');
  });
});
