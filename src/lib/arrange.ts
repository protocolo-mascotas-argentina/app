import { DAY, km, today } from './geo';
import type { PetCase, Sex } from './types';

/** How the home list is ordered and narrowed. Kept in settings so it sticks between visits. */
export interface ListPrefs {
  by: 'date' | 'near' | 'size' | 'sizeDesc';
  colors: string[]; // palette hex: cases wearing these go first, the more prominent the colour the higher
  sizes: number[]; // only these sizes; empty = all
  sex: Sex | ''; // only this sex ('U' never filters out: unknown may be either)
  days: number; // only cases from the last N days; 0 = any date
  hideChecked: boolean; // leave out cases marked as checked (the caller filters: marks live outside the cases)
  at?: { lat: number; lng: number }; // where "near" measures from, last time it was asked
}

export const LIST_DEFAULTS: ListPrefs = { by: 'date', colors: [], sizes: [], sex: '', days: 0, hideChecked: false };

/** How many choices differ from the defaults: the badge on the sort button. */
export const activeCount = (p: ListPrefs) =>
  (p.by !== 'date' ? 1 : 0) + (p.colors.length ? 1 : 0) + (p.sizes.length ? 1 : 0) + (p.sex ? 1 : 0) + (p.days ? 1 : 0) + (p.hideChecked ? 1 : 0);

/** How strongly a case wears the chosen colours: main colour 3, second 2, third 1, summed (repeats count). */
export function colorScore(c: PetCase, want: string[]): number {
  if (!want.length) return 0;
  let s = 0;
  c.colors.forEach((hex, i) => {
    if (want.includes(hex)) s += 3 - i;
  });
  return s;
}

export const distanceOf = (c: PetCase, at: { lat: number; lng: number } | null | undefined): number | null =>
  at && c.lat != null && c.lng != null ? km(at.lat, at.lng, c.lat, c.lng) : null;

const byDate = (a: PetCase, b: PetCase) => (b.date < a.date ? -1 : b.date > a.date ? 1 : b.t - a.t);

/**
 * Filters and orders cases. Colour preference ranks first, then the chosen order, then newest.
 * Cases missing the sorted field (no size, no location) go last instead of vanishing.
 */
export function arrange(cases: PetCase[], p: ListPrefs, at: { lat: number; lng: number } | null, now = Date.now()): PetCase[] {
  const since = p.days ? today(new Date(now - p.days * DAY)) : '';
  const out = cases.filter(
    (c) =>
      (!p.sizes.length || (c.size != null && p.sizes.includes(c.size))) &&
      (!p.sex || p.sex === 'U' || c.sex === p.sex || c.sex === 'U') &&
      (!since || c.date >= since),
  );
  const color = new Map(p.colors.length ? out.map((c) => [c.id, colorScore(c, p.colors)]) : []);
  const dist = new Map(p.by === 'near' && at ? out.map((c) => [c.id, distanceOf(c, at)]) : []);
  const last = (x: number | null | undefined, y: number | null | undefined, dir: 1 | -1) =>
    x == null ? (y == null ? 0 : 1) : y == null ? -1 : (x - y) * dir;
  return out.sort((a, b) => {
    const cs = (color.get(b.id) ?? 0) - (color.get(a.id) ?? 0);
    if (cs) return cs;
    let o = 0;
    if (p.by === 'near') o = last(dist.get(a.id), dist.get(b.id), 1);
    else if (p.by === 'size') o = last(a.size, b.size, 1);
    else if (p.by === 'sizeDesc') o = last(a.size, b.size, -1);
    return o || byDate(a, b);
  });
}

/** "a 800 m", "a 3,2 km", "a 41 km". */
export function kmLabel(d: number): string {
  if (d < 1) return `a ${Math.max(100, Math.round(d * 10) * 100)} m`;
  return `a ${d < 10 ? d.toFixed(1).replace('.', ',') : Math.round(d)} km`;
}
