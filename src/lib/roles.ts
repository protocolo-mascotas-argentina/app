import { DAY, km } from './geo';
import type { Kind, MatchRow, PetCase, Species } from './types';

/**
 * Roles (docs/roles.md) are derived, never stored: each open lost case of mine makes this phone a family for it,
 * each open found case a keeper. The scope of one such case is what Home's list defaults to: the posts where the
 * other side of the story would be. Local only; nothing here travels.
 */

/** What brings someone here, asked in the intro: a case kind to post, volunteering ('help'), or nothing yet. */
export type Goal = '' | 'L' | 'F' | 'S' | 'help';

/** Which parts of a scope apply; each can be dropped from Home with its tag. */
export type ScopePart = 'kind' | 'sp' | 'place' | 'date';

export interface Scope {
  id: string; // the case it serves
  kinds: Kind[];
  sp: Species;
  at: { lat: number; lng: number } | null; // radius centre, when the case has a map point
  r: number; // km
  state: string | null; // province: the place when there is no map point, or the candidate has none
  since: string | null; // earliest date (YYYY-MM-DD) a candidate may carry
  until: string | null; // latest date
}

export const SCOPE_KM = 50;
export const SCOPE_MARGIN_DAYS = 3;

const shift = (d: string, days: number) => new Date(Date.parse(d) + days * DAY).toISOString().slice(0, 10);

/** My open lost and found cases: the ones a role comes from. */
export const seekers = (cases: PetCase[]) => cases.filter((c) => c.mine && c.st === 'A' && (c.kind === 'L' || c.kind === 'F'));

/**
 * Where to look for one of my cases. Lost: found and seen posts from a few days before it got lost (a date typed a
 * day off must not hide the match). Found: lost posts from up to a few days after it was found (whoever lost it lost
 * it before, give or take the same slack), however old.
 */
export function scopeOf(c: PetCase): Scope {
  const lost = c.kind === 'L';
  const at = c.lat != null && c.lng != null ? { lat: c.lat, lng: c.lng } : null;
  return {
    id: c.id,
    kinds: lost ? ['F', 'S'] : ['L'],
    sp: c.sp,
    at,
    r: SCOPE_KM,
    state: c.state,
    since: lost ? shift(c.date, -SCOPE_MARGIN_DAYS) : null,
    until: lost ? null : shift(c.date, SCOPE_MARGIN_DAYS),
  };
}

/**
 * Whether a case falls within a scope, for the parts not dropped. A candidate with no map point is kept by the place
 * part when it names the same province, or names none: unknown is not far.
 */
export function inScope(c: PetCase, s: Scope, off: ReadonlySet<ScopePart> = new Set()): boolean {
  if (!off.has('kind') && !s.kinds.includes(c.kind)) return false;
  if (!off.has('sp') && c.sp !== s.sp) return false;
  if (!off.has('date') && ((s.since && c.date < s.since) || (s.until && c.date > s.until))) return false;
  if (!off.has('place')) {
    if (s.at && c.lat != null && c.lng != null) {
      if (km(s.at.lat, s.at.lng, c.lat, c.lng) > s.r) return false;
    } else if (s.state && c.state && c.state !== s.state) return false;
  }
  return true;
}

/**
 * Which of my cases the list serves when nothing was picked, or the pick is gone: the one with the newest comparison,
 * else the newest case. Null when I have none.
 */
export function autoSeeker(mine: PetCase[], matches: MatchRow[]): string | null {
  if (!mine.length) return null;
  const ids = new Set(mine.map((c) => c.id));
  let best: string | null = null;
  let at = -1;
  for (const m of matches) if (!m.no && ids.has(m.a) && m.at > at) (at = m.at), (best = m.a);
  return best ?? [...mine].sort((a, b) => b.t - a.t)[0].id;
}

/** "all" = no scope; anything else not among my open cases falls back to auto. */
export function pickSeeker(pick: string, mine: PetCase[], matches: MatchRow[]): string | null {
  if (pick === 'all') return null;
  return mine.some((c) => c.id === pick) ? pick : autoSeeker(mine, matches);
}
