import { DAY, km, today } from './geo';
import { keepLabel, keepSoon } from './foster';
import type { Interest, MatchRow, PetCase } from './types';
import type { Track } from './track';

/**
 * The volunteer's "needs help" queue (docs/roles.md): open lost and found cases in their zone, ranked by how much a
 * helping hand would do. Built from what this phone holds; nothing is asked of anyone.
 */
export interface Need {
  c: PetCase;
  score: number;
  why: string[];
}

export const NEW_DAYS = 2;
export const QUIET_DAYS = 21;

/** Whether a case lies in the zone set in Ajustes. Unknown places are kept: unknown is not far. */
export function inArea(c: PetCase, i: Interest | null): boolean {
  if (!i) return true;
  if (i.lat != null && i.lng != null && i.r != null && c.lat != null && c.lng != null) return km(i.lat, i.lng, c.lat, c.lng) <= i.r;
  return !i.state || !c.state || c.state === i.state;
}

export interface NeedOpts {
  area: Interest | null;
  checked: Record<string, number>;
  track: Track;
  min: number; // comparisons below this rank do not count
  now?: number;
}

/**
 * Signals, strongest first: a followed case with comparisons nobody voted on (a vote is what moves them), a case
 * posted in the last two days, a followed case with no comparison at all, a phone case whose author gave no sign of
 * life in three weeks, a found case whose foster ends within a week (its keeper is running out of time) or that
 * needs a new home. Cases I marked "revisado" or "cerrado para mí" stay out.
 */
export function needsHelp(cases: PetCase[], matches: MatchRow[], o: NeedOpts): Need[] {
  const now = o.now ?? Date.now();
  const rows = new Map<string, MatchRow[]>();
  for (const m of matches) {
    if (m.no || (m.rank ?? m.score) < o.min) continue;
    const l = rows.get(m.a);
    if (l) l.push(m);
    else rows.set(m.a, [m]);
  }
  const out: Need[] = [];
  for (const c of cases) {
    if (c.mine || c.st !== 'A' || c.kind === 'S' || c.id in o.checked || o.track[c.id]?.s === 'x' || !inArea(c, o.area)) continue;
    const why: string[] = [];
    let score = 0;
    if (c.watch) {
      const r = rows.get(c.id) ?? [];
      const unvoted = r.filter((m) => !(m.up || m.down)).length;
      if (unvoted) (score += 3), why.push(unvoted === 1 ? '1 comparación sin votos' : `${unvoted} comparaciones sin votos`);
      else if (!r.length) (score += 2), why.push('Sin comparaciones todavía');
    }
    const day = today(new Date(now));
    if (keepSoon(c, day)) (score += 3), why.push(keepLabel(c, day)!);
    if (Date.parse(c.date) >= now - NEW_DAYS * DAY) (score += 3), why.push('Nuevo');
    const quiet = Math.floor((now - c.t) / DAY);
    if (c.src !== 'mm' && quiet >= QUIET_DAYS) (score += 2), why.push(`Sin novedades hace ${quiet} días`);
    if (c.kind === 'F' && c.adopt) (score += 1), why.push('Busca hogar');
    if (score) out.push({ c, score, why });
  }
  return out.sort((a, b) => b.score - a.score || (b.c.date < a.c.date ? -1 : b.c.date > a.c.date ? 1 : 0));
}
