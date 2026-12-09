import { db, changed } from './db';

/**
 * "Follow this": a hint a sender adds to a shared case (QR `Data.f`, case file `Bundle.f`) so the receiving phone
 * follows it at once, e.g. a family member who should hear about every comparison. Unsigned on purpose: following
 * is a local flag, never trusted from peers and undone with one tap. Older phones ignore the field.
 */
export const MAX_FOLLOW = 5;

/**
 * Most cases a phone follows at once. Matching scores every followed case against everything stored, so this bounds
 * its cost on cheap phones (docs/roles.md). My own cases never count.
 */
export const MAX_WATCH = 200;

/** How many cases this phone follows now. */
export const watchCount = async () => (await db()).countFromIndex('cases', 'watch', 1);

/**
 * Follows (on) or stops following (off) the given cases, skipping mine and those already so, and stopping at
 * MAX_WATCH. Returns the ids it changed, so the caller can undo exactly those.
 */
export async function setWatch(ids: string[], on: boolean): Promise<string[]> {
  const d = await db();
  let room = on ? MAX_WATCH - (await d.countFromIndex('cases', 'watch', 1)) : Infinity;
  const tx = d.transaction('cases', 'readwrite');
  const done: string[] = [];
  for (const id of ids) {
    if (room <= 0) break;
    const c = await tx.store.get(id);
    if (!c || c.mine || !!c.watch === on) continue;
    await tx.store.put({ ...c, watch: on ? 1 : 0 });
    done.push(id);
    room--;
  }
  await tx.done;
  if (done.length) changed();
  return done;
}

/** Ids worth following: strings named in the hint that are also cases in the same payload, at most MAX_FOLLOW. */
export function followIds(hint: unknown, wires: unknown): string[] {
  if (!Array.isArray(hint) || !Array.isArray(wires)) return [];
  const sent = new Set(wires.map((w) => (Array.isArray(w) && Array.isArray(w[0]) ? w[0][1] : null)).filter((x) => typeof x === 'string'));
  return [...new Set(hint.filter((x): x is string => typeof x === 'string' && sent.has(x)))].slice(0, MAX_FOLLOW);
}

/** Follows the hinted cases this phone now holds and does not own, within MAX_WATCH. Run after the cases are stored. Returns how many it started following. */
export async function applyFollow(hint: unknown, wires: unknown): Promise<number> {
  const ids = followIds(hint, wires);
  return ids.length ? (await setWatch(ids, true)).length : 0;
}
