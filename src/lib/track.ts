import { kvGet, kvSet } from './db';

/**
 * A volunteer's own work on the cases they follow (docs/roles.md): a status and a free note per case. Kept apart from
 * the cases, like "revisado", so imports and syncs that replace case records never lose or spread it. Local only;
 * travels in the backup file and nowhere else.
 */
export type TrackStatus = 'r' | 'c' | 'f' | 'x'; // por revisar, contactado, en seguimiento, cerrado para mí

export interface TrackItem {
  s: TrackStatus | null;
  n: string; // private note
  t: number; // last change
}

export type Track = Record<string, TrackItem>;

export const TRACK_STATUS: Record<TrackStatus, string> = { r: 'Por revisar', c: 'Contactado', f: 'En seguimiento', x: 'Cerrado para mí' };
export const TRACK_ORDER: TrackStatus[] = ['r', 'c', 'f', 'x'];
export const NOTE_MAX = 2000;

export const loadTrack = () => kvGet<Track>('track', {});
export const saveTrack = (t: Track) => kvSet('track', JSON.parse(JSON.stringify(t)));

/** Drops entries for cases no longer on this phone, and entries left empty. */
export function pruneTrack(t: Track, ids: Iterable<string>): Track {
  const keep = new Set(ids);
  return Object.fromEntries(Object.entries(t).filter(([id, x]) => keep.has(id) && (x.s || x.n)));
}

/** One entry from an untrusted source (a backup file), or null if it is not one. */
export function cleanItem(x: unknown): TrackItem | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const s = typeof o.s === 'string' && (TRACK_ORDER as string[]).includes(o.s) ? (o.s as TrackStatus) : null;
  const n = typeof o.n === 'string' ? o.n.slice(0, NOTE_MAX) : '';
  const t = typeof o.t === 'number' && Number.isFinite(o.t) ? o.t : 0;
  return s || n ? { s, n, t } : null;
}

/** Merges a backup's entries into mine: per case, the newer one stays. */
export function mergeTrack(mine: Track, theirs: unknown): Track {
  const out = { ...mine };
  if (!theirs || typeof theirs !== 'object') return out;
  for (const [id, x] of Object.entries(theirs as Record<string, unknown>)) {
    const it = cleanItem(x);
    if (it && (!out[id] || out[id].t < it.t)) out[id] = it;
  }
  return out;
}
