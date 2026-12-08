/// <reference lib="webworker" />
import { db } from './db';
import { candidates, NOTIFY_FROM } from './match';
import { DEFAULTS, type Settings } from './settings';
import { tally } from './votes';
import type { Fresh, MatchRow } from './types';

/**
 * Re-scores every case I own or follow against everything stored, off the main thread.
 * Writes the matches store and returns what is worth a notice: strong matches not seen before,
 * and pairs where another phone has just voted "could be".
 */
self.onmessage = async () => {
  const d = await db();
  const all = await d.getAll('cases');
  const votes = await d.getAll('votes');
  const pk = ((await d.get('kv', 'identity')) as { pk?: string } | undefined)?.pk ?? '';
  const min = ((await d.get('kv', 'settings')) as Partial<Settings> | undefined)?.minScore ?? DEFAULTS.minScore;
  const counts = tally(votes, pk);
  const others = tally(votes.filter((v) => v.au !== pk));
  const mineOrFollowed = all.filter((c) => (c.mine || c.watch) && c.st === 'A');
  const tx = d.transaction('matches', 'readwrite');
  const store = tx.objectStore('matches');
  const fresh: Fresh[] = [];
  const now = Date.now();
  for (const c of mineOrFollowed) {
    const old = new Map((await store.index('a').getAll(c.id)).map((m) => [m.b, m]));
    const found = candidates(c, all, min, undefined, counts);
    for (const r of found) {
      const prev = old.get(r.b.id);
      old.delete(r.b.id);
      const p = c.id < r.b.id ? `${c.id}|${r.b.id}` : `${r.b.id}|${c.id}`;
      const uo = others.get(p)?.up ?? 0;
      const voted = !!prev && !prev.no && uo > (prev.uo ?? 0);
      const row: MatchRow = {
        a: c.id, b: r.b.id, score: r.score, reasons: r.reasons, km: r.km, days: r.days,
        at: prev?.at ?? now, seen: voted ? 0 : prev?.seen ?? 0, no: prev?.no ?? 0,
        rank: r.rank, up: r.up, down: r.down, uo,
      };
      await store.put(row);
      if (!prev && r.rank >= Math.max(NOTIFY_FROM, min)) fresh.push(row);
      else if (voted) fresh.push({ ...row, voted: 1 });
    }
    // A discarded pair stays discarded even if it drops out for a while (score dips, edits).
    for (const gone of old.values()) if (!gone.no) await store.delete([gone.a, gone.b]);
  }
  await tx.done;
  (self as unknown as Worker).postMessage({ fresh, total: mineOrFollowed.length });
};
