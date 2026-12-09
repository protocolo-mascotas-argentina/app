import type { MatchRow, PetCase } from './types';

/**
 * Incremental matching (docs/roles.md). A volunteer may follow up to 200 cases; scoring each against everything on
 * every change would be slow on cheap phones. The worker remembers what each case looked like at the last run and
 * re-scores a followed case against the cases that changed, unless something calls for a full sweep.
 */
export interface MatchState {
  min: number; // the threshold of the last run
  vh: string; // fingerprint of the votes at the last run
  full: number; // when the last full sweep ran
  seen: Record<string, string>; // case id → fingerprint at the last run
  fol: string[]; // the open cases I owned or followed at the last run
}

/** Scores drift with time (a lost pet's radius grows by the day): a full sweep at least this often. */
export const FULL_EVERY = 12 * 3600000;

/** What can change a score: the signed version, status, expiry, photo hash and extra photos. */
export const fingerprint = (c: PetCase) => `${c.v}.${c.st}.${c.exp}.${c.ph ?? ''}.${c.gal?.length ?? 0}`;

export const votesFingerprint = (votes: { t: number }[]) => `${votes.length}.${votes.reduce((m, v) => Math.max(m, v.t), 0)}`;

export interface Plan {
  full: boolean;
  dirty: Set<string>; // cases new or changed since the last run
  gone: Set<string>; // cases no longer stored
  next: MatchState;
}

export function plan(prev: MatchState | null | undefined, all: PetCase[], fol: string[], min: number, vh: string, now: number): Plan {
  const seen: Record<string, string> = {};
  const dirty = new Set<string>();
  for (const c of all) {
    const f = fingerprint(c);
    seen[c.id] = f;
    if (prev?.seen[c.id] !== f) dirty.add(c.id);
  }
  const gone = new Set(prev ? Object.keys(prev.seen).filter((id) => !(id in seen)) : []);
  const full = !prev || prev.min !== min || prev.vh !== vh || now - prev.full >= FULL_EVERY;
  return { full, dirty, gone, next: { min, vh, full: full ? now : prev!.full, seen, fol } };
}

/** Whether a followed case must be scored against everything: a full sweep, it changed, or it was not followed. */
export const needsAll = (p: Plan, id: string, prevFol: ReadonlySet<string>) => p.full || p.dirty.has(id) || !prevFol.has(id);

/**
 * Of a case's stored rows, which to keep when only some candidates were re-scored: the rows of candidates that did
 * not change. Discarded rows always stay (a discard holds while I keep the case).
 */
export const keepRow = (m: MatchRow, p: Plan) => !!m.no || !(p.dirty.has(m.b) || p.gone.has(m.b));

/**
 * A case's rows after a run: its best `limit`, among old rows that still hold and the rows just scored. Returns what
 * to write and which candidates to delete. Discarded rows are never deleted.
 */
export function mergeRows(stored: MatchRow[], scored: MatchRow[], p: Plan, whole: boolean, limit: number): { put: MatchRow[]; del: string[]; keep: Set<string> } {
  const kept = whole ? [] : stored.filter((m) => !m.no && keepRow(m, p));
  const best = [...kept, ...scored].sort((x, y) => (y.rank ?? y.score) - (x.rank ?? x.score) || y.score - x.score).slice(0, limit);
  const keep = new Set(best.map((m) => m.b));
  return { put: scored.filter((r) => keep.has(r.b)), del: stored.filter((m) => !m.no && !keep.has(m.b)).map((m) => m.b), keep };
}
