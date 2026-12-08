import type { PetCase } from './types';
import { ulidTime } from './ulid';
import { MM_AUTHOR } from './wire';

/**
 * Reputation of each author key, from the signed cases this phone holds. There is no server,
 * so every phone builds its own ranking from what reached it, and nobody can add to it
 * except by posting cases (at most 20 open per key, see sync.ts).
 */
export interface Rep {
  au: string; // author public key
  days: number; // days active: creation of their first case to the last change of any, inclusive
  shared: number; // their cases that another phone passed along before they got here (hops ≥ 2)
  L: number; // lost posts
  F: number; // found posts
  S: number; // seen posts
  points: number;
}

const DAY = 86_400_000;
export const MAX_DAYS = 365; // days stop adding points after a year, so age alone cannot top the list

/** Points: 1 per full week active, 2 per case others passed along, 3 per lost, 5 per found, 2 per seen. */
export const pointsOf = (r: Omit<Rep, 'au' | 'points'>) =>
  Math.floor(Math.min(r.days, MAX_DAYS) / 7) + 2 * r.shared + 3 * r.L + 5 * r.F + 2 * r.S;

export function ranking(cases: PetCase[]): Rep[] {
  const by = new Map<string, { first: number; last: number; shared: number; L: number; F: number; S: number }>();
  for (const c of cases) {
    if (c.au === MM_AUTHOR || !c.sig) continue; // imported site posts have no author key
    const born = Math.min(ulidTime(c.id) ?? c.t, c.t);
    const a = by.get(c.au) ?? { first: born, last: c.t, shared: 0, L: 0, F: 0, S: 0 };
    a.first = Math.min(a.first, born);
    a.last = Math.max(a.last, c.t);
    if (!c.mine && c.hops >= 2) a.shared++;
    a[c.kind]++;
    by.set(c.au, a);
  }
  const out: Rep[] = [];
  for (const [au, a] of by) {
    const r = { days: Math.floor((a.last - a.first) / DAY) + 1, shared: a.shared, L: a.L, F: a.F, S: a.S };
    out.push({ au, ...r, points: pointsOf(r) });
  }
  return out.sort((x, y) => y.points - x.points || y.days - x.days || (x.au < y.au ? -1 : 1));
}
