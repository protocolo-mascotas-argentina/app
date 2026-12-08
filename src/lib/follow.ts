import { db, changed } from './db';

/**
 * "Follow this": a hint a sender adds to a shared case (QR `Data.f`, case file `Bundle.f`) so the receiving phone
 * follows it at once, e.g. a family member who should hear about every comparison. Unsigned on purpose: following
 * is a local flag, never trusted from peers and undone with one tap. Older phones ignore the field.
 */
export const MAX_FOLLOW = 5;

/** Ids worth following: strings named in the hint that are also cases in the same payload, at most MAX_FOLLOW. */
export function followIds(hint: unknown, wires: unknown): string[] {
  if (!Array.isArray(hint) || !Array.isArray(wires)) return [];
  const sent = new Set(wires.map((w) => (Array.isArray(w) && Array.isArray(w[0]) ? w[0][1] : null)).filter((x) => typeof x === 'string'));
  return [...new Set(hint.filter((x): x is string => typeof x === 'string' && sent.has(x)))].slice(0, MAX_FOLLOW);
}

/** Follows the hinted cases this phone now holds and does not own. Run after the cases are stored. Returns how many it started following. */
export async function applyFollow(hint: unknown, wires: unknown): Promise<number> {
  const ids = followIds(hint, wires);
  if (!ids.length) return 0;
  const tx = (await db()).transaction('cases', 'readwrite');
  let n = 0;
  for (const id of ids) {
    const c = await tx.store.get(id);
    if (!c || c.mine || c.watch) continue;
    await tx.store.put({ ...c, watch: 1 });
    n++;
  }
  await tx.done;
  if (n) changed();
  return n;
}
