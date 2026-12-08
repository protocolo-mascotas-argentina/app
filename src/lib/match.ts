import { km, daysBetween } from './geo';
import { hamming } from './image';
import { fold, yearsOld } from './vocab';
import type { PetCase } from './types';
import { pairKey, voteBoost, type Tally } from './votes';
import { MM_AUTHOR } from './wire';
import { breedIdOf } from './breeds';

/**
 * Port of misionmascota.org's engine, misionmascota-petcompare/14, as the MEIDAM-AR Intercambio 0.3.0
 * annex "Comparación de casos" describes it (section A, the score, exactly; section B, the preselection,
 * with the province fallback of section C for cases without coordinates). test/fixtures/petcompare-14.json
 * holds the annex's reference vectors and the tests replay them.
 *
 * One departure, so it carries its own id: breed_id is active, with the catalogue of the draft annex
 * docs/meidam-breed-id.md, and like tags it only lifts a pair (a breed claim is too often wrong to sink one).
 * Without breed codes on both sides the score is the reference engine's to the decimal.
 */
export const REFERENCE_ENGINE = 'misionmascota-petcompare/14';
export const ENGINE = `${REFERENCE_ENGINE}+breed_id/1`;

/** U_c: from here a pair is a match. */
export const MATCH_FROM = 80;
/** 0.8 · U_c: from here a pair goes to review. */
export const SHOW_FROM = 64;
export const NOTIFY_FROM = MATCH_FROM;

export const R0 = 60; // km, a lost pet's search radius on the day it got lost
export const R_MAX = 1500;

const WEIGHTS = {
  breed_id: 120, size: 100, coat_colors: 90, distance_bonus: 50, tags: 40, collar_color: 30, tail_length: 25,
  collar: 20, idtag: 20, coat_length: 15, neutered: 10, eyes_color: 10, age: 5,
} as const;
export type Criterion = keyof typeof WEIGHTS;
export const WEIGHT_SUM = Object.values(WEIGHTS).reduce((a, b) => a + b, 0); // 535

const COLOR_THRESHOLD = 25;
const POSITION_EMPHASIS = 0.45;
const POSITION_WEIGHTS = [0.5, 0.3, 0.2];
const SEX_U = 0.85;
/** Criteria that count only when they agree: a mismatch adds nothing to S or to W_a. */
const POSITIVE_ONLY: Criterion[] = ['tags', 'breed_id'];

/** 1 same breed code, 0 different, null when either side has none (a mix, a guess, or no breed given). */
function breedId(a: PetCase, b: PetCase): number | null {
  const x = breedIdOf(a), y = breedIdOf(b);
  return x == null || y == null ? null : x === y ? 1 : 0;
}

/**
 * Criteria built on fields misionmascota.org's public API never sends: against one of its posts they are
 * unknown, not missing, so they stay out (as the engine does for a case received from another platform).
 */
const NOT_FROM_MM: Criterion[] = ['age', 'neutered', 'eyes_color', 'tail_length', 'collar', 'collar_color', 'idtag'];

export interface Comparison {
  criteria: Partial<Record<Criterion, number | null>>;
  s: number; // S
  wa: number; // W_a
  pct: number;
}

// --- colours: CIE76 ΔE in CIELAB, sim = lineal(ΔE, 25) ---

function lab(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return null;
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => {
    const c = parseInt(h, 16) / 255;
    return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92;
  });
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047);
  const y = f(r * 0.2126729 + g * 0.7151522 + b * 0.072175);
  const z = f((r * 0.0193339 + g * 0.119192 + b * 0.9503041) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
export function colorSim(a: string, b: string): number {
  const p = lab(a), q = lab(b);
  if (!p || !q) return 0;
  return lineal(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), COLOR_THRESHOLD);
}
const lineal = (d: number, t: number) => (d <= t ? 1 - d / t : 0);

function coatColors(a: (string | null)[], b: (string | null)[]): number | null {
  const fa = a.filter((x): x is string => !!x), fb = b.filter((x): x is string => !!x);
  if (!fa.length && !fb.length) return null;
  if (!fa.length || !fb.length) return 0;
  // by position
  let ps = 0, pw = 0;
  for (let i = 0; i < 3; i++) {
    if (a[i] && b[i]) {
      ps += colorSim(a[i]!, b[i]!) * POSITION_WEIGHTS[i];
      pw += POSITION_WEIGHTS[i];
    }
  }
  const P = pw > 0 ? ps / pw : 0;
  // free pairing, greedy; a stable sort keeps ties in the order they were formed
  const pairs: { i: number; j: number; s: number }[] = [];
  fa.forEach((x, i) => fb.forEach((y, j) => pairs.push({ i, j, s: colorSim(x, y) })));
  pairs.sort((p, q) => q.s - p.s);
  const ui = new Set<number>(), uj = new Set<number>();
  let total = 0;
  for (const p of pairs) {
    if (ui.has(p.i) || uj.has(p.j)) continue;
    total += p.s;
    ui.add(p.i);
    uj.add(p.j);
  }
  const G = Math.min(total / Math.max(fa.length, fb.length), 1);
  return Math.min(POSITION_EMPHASIS * P + (1 - POSITION_EMPHASIS) * G, 1);
}

// --- the other criteria, each 0..1, or null when it does not apply ---

const bothNull = (a: unknown, b: unknown) => a == null && b == null;

function linealOrZero(a: number | null | undefined, b: number | null | undefined, t: number): number | null {
  if (bothNull(a, b)) return null;
  if (a == null || b == null) return 0;
  return lineal(Math.abs(a - b), t);
}
function colorOrZero(a: string | null | undefined, b: string | null | undefined): number | null {
  if (bothNull(a, b)) return null;
  if (!a || !b) return 0;
  return colorSim(a, b);
}
function coatLength(a: number | null, b: number | null): number | null {
  if (bothNull(a, b)) return null;
  if (a == null || b == null || (a === 0 && b === 0)) return 0;
  return 1 - Math.abs(a - b) / Math.max(a, b);
}
function neutered(a: string | null | undefined, b: string | null | undefined): number | null {
  if (bothNull(a, b)) return null;
  const x = a ?? 'U', y = b ?? 'U';
  return x === y ? 1 : x === 'U' || y === 'U' ? 0.5 : 0;
}
function collar(a: string | null | undefined, b: string | null | undefined): number | null {
  if (bothNull(a, b)) return null;
  if (a === b) return 1;
  return a === 'U' || b === 'U' ? 0.5 : 0;
}
function idtag(a: string | null | undefined, b: string | null | undefined): number | null {
  if (bothNull(a, b)) return null;
  if (a == null || b == null) return 0.5;
  if (a === b) return a === 'Y' ? 1 : 0.5; // shared absence is not rewarded
  return a === 'U' || b === 'U' ? 0.5 : 0;
}

/** Argentina's calendar day at a moment (UTC−3, no DST). */
const AR = 3 * 3600_000;
const dayAR = (t: number) => new Date(t - AR).toISOString().slice(0, 10);
const midnightAR = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) + AR;

/**
 * R(t): the lost pet's search radius grows with the months since it got lost, fraction included:
 * 60 km on the day, 180 km at one month, 300 km at two, up to 1500 km.
 */
export function radiusKm(lostDate: string, now: number): number {
  const [y, m, d] = lostDate.split('-').map(Number);
  if (now < midnightAR(y, m, d)) return R0;
  let k = 0;
  while (midnightAR(y, m + k + 1, d) <= now) if (++k >= 12) return R_MAX; // (2·12 + 1) · 60 = 1500
  const A = midnightAR(y, m + k, d), B = midnightAR(y, m + k + 1, d);
  return Math.min(R_MAX, Math.max(R0, Math.trunc((2 * (k + (now - A) / (B - A)) + 1) * R0)));
}

/**
 * Section A: the score of two pets, symmetric. Null when species or sex rule the pair out
 * (the engine gives 0 with the whole weight then). skip: criteria left out entirely.
 */
export function petCompare(a: PetCase, b: PetCase, dist: number | null, radius: number | null, now: number, skip: Criterion[] = []): Comparison | null {
  if (a.sp !== b.sp) return null;
  let m = 1;
  if (a.sex !== b.sex) {
    if (a.sex === 'U' || b.sex === 'U') m = SEX_U;
    else return null;
  }
  const on = dayAR(now);
  const age = (c: PetCase) => (c.dob ? yearsOld(c.dob, on) : null);
  const all: Record<Criterion, number | null> = {
    breed_id: breedId(a, b),
    size: linealOrZero(a.size, b.size, 2),
    age: linealOrZero(age(a), age(b), 6),
    coat_colors: coatColors([0, 1, 2].map((i) => a.colors[i] ?? null), [0, 1, 2].map((i) => b.colors[i] ?? null)),
    eyes_color: colorOrZero(a.eyes, b.eyes),
    coat_length: coatLength(a.coat, b.coat),
    tail_length: linealOrZero(a.tail, b.tail, 2),
    neutered: neutered(a.neu, b.neu),
    collar: collar(a.collar, b.collar),
    collar_color: colorOrZero(a.collarHex, b.collarHex),
    idtag: idtag(a.idtag, b.idtag),
    tags: null, // MEIDAM-AR carries no tags
    distance_bonus: dist == null || radius == null || radius <= 0 ? null : dist <= 0 ? 1 : dist >= radius ? 0 : 1 - dist / radius,
  };
  const criteria: Comparison['criteria'] = {};
  let s = 0, wa = 0;
  for (const k of Object.keys(all) as Criterion[]) {
    const v = skip.includes(k) ? null : all[k];
    criteria[k] = v;
    if (v == null) continue;
    s += v * WEIGHTS[k];
    wa += POSITIVE_ONLY.includes(k) ? v * WEIGHTS[k] : WEIGHTS[k]; // these only ever lift a pair
  }
  s *= m;
  if (wa <= 0) wa = 1;
  return { criteria, s, wa, pct: Math.trunc((100 * s) / wa) };
}

/**
 * The least a case needs before it is compared: a size and at least one coat colour, the two heaviest traits anyone can
 * tell at a glance. The engine leaves out a trait missing on both sides, so two cases without them would score on
 * distance alone and look like a near-certain match. Not part of the reference engine: it is a preselection rule.
 */
export const comparable = (c: PetCase) => c.size != null && c.colors.some(Boolean);

export interface Scored {
  score: number;
  reasons: string[];
  km: number | null;
  days: number;
  photo: number; // rank bonus or penalty from the photos; not part of the score
}

/**
 * Compares a lost case with a found or seen one: preselection first (species, opposite kinds, both active,
 * size and colour known on both, found on or after the day it got lost, within the lost pet's growing radius or,
 * without coordinates, in the same province), then the engine's score with reasons in Spanish.
 */
export function score(a: PetCase, b: PetCase, now = Date.now()): Scored | null {
  if (a.sp !== b.sp || a.st !== 'A' || b.st !== 'A' || a.id === b.id) return null;
  const lost = a.kind === 'L' ? a : b.kind === 'L' ? b : null;
  const other = lost === a ? b : a;
  if (!lost || other.kind === 'L') return null;
  if (!comparable(a) || !comparable(b)) return null; // too little to compare: hidden, never notified

  const days = daysBetween(lost.date, other.date);
  if (days < 0) return null; // found before it got lost: not the same animal

  let dist: number | null = null;
  let radius: number | null = null;
  if (a.lat != null && a.lng != null && b.lat != null && b.lng != null) {
    dist = km(a.lat, a.lng, b.lat, b.lng);
    radius = radiusKm(lost.date, now);
    if (dist > radius) return null;
  } else if (!a.state || a.state !== b.state) return null;

  const skip = a.au === MM_AUTHOR || b.au === MM_AUTHOR ? NOT_FROM_MM : [];
  const r = petCompare(a, b, dist, radius, now, skip);
  if (!r) return null;
  const k = r.criteria;
  const reasons: string[] = [];
  const at = (v: number | null | undefined, min: number) => v != null && v >= min;

  if (k.size === 1) reasons.push('mismo tamaño');
  if (at(k.coat_colors, 0.8)) reasons.push('colores muy parecidos');
  else if (at(k.coat_colors, 0.6)) reasons.push('colores parecidos');
  if (a.sex !== 'U' && a.sex === b.sex) reasons.push('mismo sexo');
  if (k.coat_length === 1) reasons.push('mismo largo de pelo');
  if (at(k.eyes_color, 0.8)) reasons.push('mismo color de ojos');
  if (k.tail_length === 1) reasons.push(a.tail ? 'los dos con cola' : 'los dos sin cola');
  if (k.collar === 1 && a.collar !== 'U') reasons.push(a.collar === 'Y' ? 'los dos con collar' : 'los dos sin collar');
  if (at(k.collar_color, 0.8)) reasons.push('mismo color de collar');
  if (k.idtag === 1) reasons.push('los dos con chapita');
  if (k.neutered === 1 && a.neu === 'Y') reasons.push('los dos castrados');
  if (k.age === 1) reasons.push('misma edad');
  if (k.breed_id === 1 || (a.breed && b.breed && fold(a.breed) === fold(b.breed))) reasons.push('misma raza');
  if (dist != null) reasons.push(dist < 1 ? 'a menos de 1 km' : `a ${Math.round(dist)} km`);
  else reasons.push('misma provincia');
  reasons.push(days === 0 ? 'mismo día' : `${days} días de diferencia`);

  // Photos are not in the engine's score: like votes, they only move a pair up or down the list.
  let photo = 0;
  const h = bestHamming(a, b);
  if (h != null) {
    if (h <= 10) {
      photo = 12;
      reasons.unshift('foto muy parecida');
    } else if (h <= 16) {
      photo = 5;
      reasons.unshift('foto parecida');
    } else if (h >= 30) photo = -5;
  }

  return { score: Math.max(0, Math.min(100, r.pct)), reasons, km: dist, days, photo };
}

/** Closest pair among all photos of both cases (main and gallery), or null if either has none. */
function bestHamming(a: PetCase, b: PetCase): number | null {
  const pa = [a.ph, ...(a.gal ?? []).map((i) => i.ph)].filter((x): x is string => !!x);
  const pb = [b.ph, ...(b.gal ?? []).map((i) => i.ph)].filter((x): x is string => !!x);
  let best: number | null = null;
  for (const x of pa) for (const y of pb) best = Math.min(best ?? 64, hamming(x, y));
  return best;
}

export interface Candidate extends Scored {
  b: PetCase;
  rank: number; // score moved by photos and community votes: decides order and whether it shows
  up: number;
  down: number;
  me: Tally['me'];
}

/**
 * Best candidates for one case among all others. Similar photos and votes from people who looked at a pair
 * move it up or down a little (voteBoost), so a borderline candidate that others think is the one comes into
 * view. The score shown stays the engine's own.
 */
export function candidates(c: PetCase, all: PetCase[], min = SHOW_FROM, limit = 30, votes?: Map<string, Tally>, now = Date.now()): Candidate[] {
  const out: Candidate[] = [];
  for (const o of all) {
    const r = score(c, o, now);
    if (!r) continue;
    const t = votes?.get(pairKey(c.id, o.id)[0]);
    const rank = r.score + r.photo + voteBoost(t);
    if (rank >= min) out.push({ ...r, b: o, rank, up: t?.up ?? 0, down: t?.down ?? 0, me: t?.me ?? 0 });
  }
  return out.sort((x, y) => y.rank - x.rank || y.score - x.score).slice(0, limit);
}
