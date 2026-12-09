import { describe, expect, it } from 'vitest';
import { cleanItem, mergeTrack, pruneTrack, NOTE_MAX } from '../src/lib/track';
import { inArea, needsHelp } from '../src/lib/needs';
import { FULL_EVERY, fingerprint, keepRow, mergeRows, needsAll, plan, votesFingerprint } from '../src/lib/rematch';
import { digestDue, digestText, newInArea, urgent } from '../src/lib/digest';
import type { MatchRow, PetCase } from '../src/lib/types';

const DAY = 86400000;
const NOW = Date.parse('2026-12-09T15:00:00');
let n = 0;
const c = (o: Partial<PetCase> = {}): PetCase =>
  ({
    id: `c${n++}`, kind: 'L', st: 'A', sp: 'D', date: '2026-11-01', state: 'Buenos Aires', lat: null, lng: null,
    v: 1, t: NOW, exp: NOW + 30 * DAY, ph: null, gal: null, mine: 0, watch: 0, src: 'peer', rx: 0, ...o,
  }) as PetCase;
const m = (a: string, b: string, o: Partial<MatchRow> = {}): MatchRow => ({ a, b, score: 85, reasons: [], km: null, days: 0, at: 0, seen: 0, ...o });

describe('track', () => {
  it('prunes gone cases and empty entries', () => {
    const t = { a: { s: 'c' as const, n: '', t: 1 }, b: { s: null, n: '', t: 1 }, gone: { s: 'r' as const, n: 'x', t: 1 } };
    expect(Object.keys(pruneTrack(t, ['a', 'b']))).toEqual(['a']);
  });
  it('cleans untrusted entries', () => {
    expect(cleanItem({ s: 'zz', n: 'hola', t: 5 })).toEqual({ s: null, n: 'hola', t: 5 });
    expect(cleanItem({ s: 'x' })).toEqual({ s: 'x', n: '', t: 0 });
    expect(cleanItem({ n: 'a'.repeat(NOTE_MAX + 50) })!.n).toHaveLength(NOTE_MAX);
    expect(cleanItem({})).toBe(null);
    expect(cleanItem('junk')).toBe(null);
  });
  it('merges keeping the newer entry per case', () => {
    const mine = { a: { s: 'c' as const, n: 'mine', t: 10 } };
    const out = mergeTrack(mine, { a: { s: 'r', n: 'old', t: 5 }, b: { s: 'f', n: '', t: 1 }, c: 7 });
    expect(out.a.n).toBe('mine');
    expect(out.b.s).toBe('f');
    expect(out.c).toBeUndefined();
    expect(mergeTrack(mine, { a: { s: 'x', n: 'new', t: 20 } }).a.n).toBe('new');
  });
});

describe('needsHelp', () => {
  const opts = { area: null, checked: {}, track: {}, min: 80, now: NOW };

  it('keeps others\' open lost/found cases with a signal, strongest first', () => {
    const fresh = c({ date: '2026-12-08' });
    const unvoted = c({ watch: 1, date: '2026-12-08' });
    const quiet = c({ t: NOW - 30 * DAY });
    const calm = c();
    const r = needsHelp([calm, quiet, fresh, unvoted], [m(unvoted.id, 'x')], opts);
    expect(r.map((x) => x.c.id)).toEqual([unvoted.id, fresh.id, quiet.id]);
    expect(r[0].why).toEqual(['1 comparación sin votos', 'Nuevo']);
    expect(r[2].why).toEqual(['Sin novedades hace 30 días']);
  });

  it('a followed case with no comparison, or only voted ones', () => {
    const none = c({ watch: 1 }), voted = c({ watch: 1 });
    const r = needsHelp([none, voted], [m(voted.id, 'x', { up: 1 }), m(none.id, 'y', { rank: 50 })], opts);
    expect(r.map((x) => [x.c.id, x.why])).toEqual([[none.id, ['Sin comparaciones todavía']]]);
  });

  it('leaves out mine, seen, closed, checked, closed-for-me, site imports gone quiet and out-of-area cases', () => {
    const date = '2026-12-08';
    const keep = c({ date });
    const out = [
      c({ date, mine: 1 }), c({ date, kind: 'S' }), c({ date, st: 'R' }), c({ id: 'chk', date }), c({ id: 'tx', date }),
      c({ t: NOW - 40 * DAY, src: 'mm' }), c({ date, state: 'Salta' }),
    ];
    const r = needsHelp([keep, ...out], [], { ...opts, checked: { chk: 1 }, track: { tx: { s: 'x', n: '', t: 1 } }, area: { state: 'Buenos Aires' } });
    expect(r.map((x) => x.c.id)).toEqual([keep.id]);
  });

  it('inArea: radius by point, province otherwise, unknown kept', () => {
    const i = { lat: -34.6, lng: -58.38, r: 30, state: 'Buenos Aires' };
    expect(inArea(c({ lat: -34.7, lng: -58.4 }), i)).toBe(true);
    expect(inArea(c({ lat: -31.4, lng: -64.2, state: 'Córdoba' }), i)).toBe(false);
    expect(inArea(c({ state: 'Córdoba' }), i)).toBe(false);
    expect(inArea(c({ state: null }), i)).toBe(true);
    expect(inArea(c({ state: 'Salta' }), null)).toBe(true);
  });
});

describe('rematch plan', () => {
  const a = c({ id: 'A' }), b = c({ id: 'B' });

  it('first run is a full sweep with everything dirty', () => {
    const p = plan(null, [a, b], ['A'], 80, '0.0', NOW);
    expect(p.full).toBe(true);
    expect([...p.dirty].sort()).toEqual(['A', 'B']);
  });

  it('next run: only changed and gone cases, partial unless something calls for a full sweep', () => {
    const p0 = plan(null, [a, b], ['A'], 80, '0.0', NOW).next;
    const b2 = { ...b, v: 2 };
    const nw = c({ id: 'N' });
    const p = plan(p0, [a, b2, nw], ['A'], 80, '0.0', NOW + 1000);
    expect(p.full).toBe(false);
    expect([...p.dirty].sort()).toEqual(['B', 'N']);
    expect(p.next.full).toBe(NOW);
    const g = plan(p0, [a], ['A'], 80, '0.0', NOW + 1000);
    expect([...g.gone]).toEqual(['B']);
    expect(plan(p0, [a, b], ['A'], 70, '0.0', NOW).full).toBe(true); // threshold changed
    expect(plan(p0, [a, b], ['A'], 80, '1.5', NOW).full).toBe(true); // votes changed
    expect(plan(p0, [a, b], ['A'], 80, '0.0', NOW + FULL_EVERY).full).toBe(true); // time drift
  });

  it('a followed case is scored against everything when it changed or was not followed before', () => {
    const p0 = plan(null, [a, b], ['A'], 80, '0.0', NOW).next;
    const p = plan(p0, [a, { ...b, st: 'R' as const }], ['A', 'B'], 80, '0.0', NOW + 1);
    const prevFol = new Set(p0.fol);
    expect(needsAll(p, 'A', prevFol)).toBe(false);
    expect(needsAll(p, 'B', prevFol)).toBe(true);
  });

  it('keeps rows of unchanged candidates and every discarded row', () => {
    const p0 = plan(null, [a, b], ['A'], 80, '0.0', NOW).next;
    const p = plan(p0, [a, { ...b, v: 3 }], ['A'], 80, '0.0', NOW + 1);
    expect(keepRow(m('A', 'B'), p)).toBe(false);
    expect(keepRow(m('A', 'B', { no: 1 }), p)).toBe(true);
    expect(keepRow(m('A', 'Z'), p)).toBe(true);
  });

  it('merges: changed candidates re-scored or dropped, unchanged kept, best few only, discards never deleted', () => {
    const all = ['A', 'B', 'C', 'D', 'E'].map((id) => c({ id }));
    const p0 = plan(null, all, ['A'], 80, '0.0', NOW).next;
    const p = plan(p0, all.map((x) => (x.id === 'B' || x.id === 'C' ? { ...x, v: 2 } : x)), ['A'], 80, '0.0', NOW + 1);
    const stored = [m('A', 'B', { score: 90 }), m('A', 'C', { score: 88 }), m('A', 'D', { score: 81 }), m('A', 'E', { score: 82, no: 1 })];
    // B re-scored lower, C no longer a candidate; D unchanged stays.
    const r = mergeRows(stored, [m('A', 'B', { score: 84 })], p, false, 30);
    expect(r.put.map((x) => x.b)).toEqual(['B']);
    expect(r.del).toEqual(['C']);
    expect([...r.keep].sort()).toEqual(['B', 'D']);
    // Limit: only the best one stays.
    const r1 = mergeRows(stored, [m('A', 'B', { score: 84 })], p, false, 1);
    expect(r1.del.sort()).toEqual(['C', 'D']);
    // Whole sweep: stored rows count for nothing, the new ones decide.
    const w = mergeRows(stored, [m('A', 'D', { score: 81 })], p, true, 30);
    expect(w.del.sort()).toEqual(['B', 'C']);
  });

  it('fingerprints change with what scores read', () => {
    expect(fingerprint(a)).not.toBe(fingerprint({ ...a, ph: 'ff' }));
    expect(fingerprint(a)).toBe(fingerprint({ ...a, rx: 99, hops: 3 }));
    expect(votesFingerprint([{ t: 5 }, { t: 9 }])).toBe('2.9');
  });
});

describe('digest', () => {
  it('urgent: strong scores or a fresh "Puede ser"', () => {
    expect(urgent({ score: 92 })).toBe(true);
    expect(urgent({ score: 85, rank: 90 })).toBe(true);
    expect(urgent({ score: 85 })).toBe(false);
    expect(urgent({ score: 70, voted: 1 })).toBe(true);
  });

  it('is due once a day from 9:00', () => {
    const nine = new Date(NOW);
    nine.setHours(9, 0, 0, 0);
    const t9 = nine.getTime();
    expect(digestDue(t9 - DAY, t9 - 60000)).toBe(false); // before 9
    expect(digestDue(t9 - 60000, t9 + 1)).toBe(true);
    expect(digestDue(t9 + 1, t9 + 3600000)).toBe(false); // already sent today
  });

  it('counts new cases in the zone and words the summary', () => {
    const cs = [c({ rx: 10 }), c({ rx: 10, kind: 'S' }), c({ rx: 10, mine: 1 }), c({ rx: 1 }), c({ rx: 10, state: 'Salta' })];
    expect(newInArea(cs, { state: 'Buenos Aires' }, 5)).toBe(1);
    expect(digestText(0, 0)).toBe(null);
    expect(digestText(1, 3)).toBe('1 comparación nueva en los casos que seguís · 3 casos nuevos en tu zona');
    expect(digestText(4, 0)).toBe('4 comparaciones nuevas en los casos que seguís');
  });
});
