import { describe, expect, it } from 'vitest';
import { autoSeeker, inScope, pickSeeker, scopeOf, seekers, type ScopePart } from '../src/lib/roles';
import type { MatchRow, PetCase } from '../src/lib/types';

let n = 0;
const c = (o: Partial<PetCase> = {}): PetCase =>
  ({
    id: `c${n++}`, kind: 'F', st: 'A', sp: 'D', name: null, sex: 'M', size: 3, coat: 1, pat: 'S', colors: [],
    breed: null, desc: null, date: '2026-12-01', state: 'Buenos Aires', city: null, zone: null, lat: null, lng: null,
    t: 0, mine: 0, watch: 0, ...o,
  }) as PetCase;
const m = (a: string, b: string, at: number, no?: 0 | 1): MatchRow => ({ a, b, score: 80, reasons: [], km: null, days: 0, at, seen: 0, no });

describe('seekers', () => {
  it('keeps my open lost and found cases only', () => {
    const lost = c({ kind: 'L', mine: 1 }), found = c({ kind: 'F', mine: 1 });
    const seen = c({ kind: 'S', mine: 1 }), closed = c({ kind: 'L', mine: 1, st: 'R' }), other = c({ kind: 'L' });
    expect(seekers([lost, found, seen, closed, other]).map((x) => x.id)).toEqual([lost.id, found.id]);
  });
});

describe('scopeOf / inScope', () => {
  const lost = c({ kind: 'L', mine: 1, date: '2026-12-10', lat: -34.6, lng: -58.38 });
  const s = scopeOf(lost);

  it('a lost case looks among found and seen of the same species', () => {
    expect(s.kinds).toEqual(['F', 'S']);
    expect(inScope(c({ kind: 'F', date: '2026-12-11' }), s)).toBe(true);
    expect(inScope(c({ kind: 'S', date: '2026-12-11' }), s)).toBe(true);
    expect(inScope(c({ kind: 'L', date: '2026-12-11' }), s)).toBe(false);
    expect(inScope(c({ kind: 'F', sp: 'C', date: '2026-12-11' }), s)).toBe(false);
  });

  it('a lost case allows a few days of slack before its date', () => {
    expect(inScope(c({ date: '2026-12-07' }), s)).toBe(true);
    expect(inScope(c({ date: '2026-12-06' }), s)).toBe(false);
  });

  it('measures distance from the map point, falls back to province for candidates without one', () => {
    expect(inScope(c({ date: '2026-12-11', lat: -34.9, lng: -58.4 }), s)).toBe(true); // ~33 km
    expect(inScope(c({ date: '2026-12-11', lat: -35.6, lng: -58.4 }), s)).toBe(false); // ~110 km
    expect(inScope(c({ date: '2026-12-11', state: 'Córdoba' }), s)).toBe(false);
    expect(inScope(c({ date: '2026-12-11', state: null }), s)).toBe(true);
  });

  it('a found case looks among lost cases from before it, plus slack', () => {
    const f = scopeOf(c({ kind: 'F', mine: 1, date: '2026-12-10', state: 'Córdoba' }));
    expect(f.kinds).toEqual(['L']);
    expect(inScope(c({ kind: 'L', date: '2025-01-01', state: 'Córdoba' }), f)).toBe(true);
    expect(inScope(c({ kind: 'L', date: '2026-12-13', state: 'Córdoba' }), f)).toBe(true);
    expect(inScope(c({ kind: 'L', date: '2026-12-14', state: 'Córdoba' }), f)).toBe(false);
    expect(inScope(c({ kind: 'L', date: '2026-12-01', state: 'Buenos Aires' }), f)).toBe(false);
  });

  it('dropped parts stop filtering', () => {
    const off = new Set<ScopePart>(['kind', 'sp', 'date', 'place']);
    expect(inScope(c({ kind: 'L', sp: 'C', date: '2020-01-01', state: 'Salta' }), s, off)).toBe(true);
  });
});

describe('autoSeeker / pickSeeker', () => {
  const a = c({ kind: 'L', mine: 1, t: 5 }), b = c({ kind: 'F', mine: 1, t: 9 });

  it('picks the case with the newest comparison, ignoring discarded ones', () => {
    expect(autoSeeker([a, b], [m(a.id, 'x', 10), m(b.id, 'y', 5), m(b.id, 'z', 20, 1)])).toBe(a.id);
  });

  it('falls back to the newest case, null with none', () => {
    expect(autoSeeker([a, b], [])).toBe(b.id);
    expect(autoSeeker([], [])).toBe(null);
  });

  it('keeps a valid pick, "all" means no scope, a stale pick falls back to auto', () => {
    expect(pickSeeker(a.id, [a, b], [])).toBe(a.id);
    expect(pickSeeker('all', [a, b], [])).toBe(null);
    expect(pickSeeker('gone', [a, b], [])).toBe(b.id);
  });
});
