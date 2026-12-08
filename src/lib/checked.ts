import { kvGet, kvSet } from './db';

/**
 * Cases the user marked as already looked at, by case id, with when. Kept apart from the cases
 * (not a field on them) so imports and syncs, which replace case records, never lose or spread it.
 */
export type Checked = Record<string, number>;

export const loadChecked = () => kvGet<Checked>('checked', {});
export const saveChecked = (c: Checked) => kvSet('checked', { ...c });

/** Drops marks for cases no longer on this phone (expired, deleted). */
export function pruneChecked(c: Checked, ids: Iterable<string>): Checked {
  const keep = new Set(ids);
  return Object.fromEntries(Object.entries(c).filter(([id]) => keep.has(id)));
}
