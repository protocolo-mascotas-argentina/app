/// <reference lib="webworker" />
import { db } from './db';
import { candidates, NOTIFY_FROM } from './match';
import { DEFAULTS, type Settings } from './settings';
import { tally } from './votes';
import { mergeRows, needsAll, plan, votesFingerprint, type MatchState } from './rematch';
import type { Fresh, MatchRow } from './types';

const LIMIT = 30; // candidates kept per case

/**
 * Scores the cases I own or follow against everything stored, off the main thread. A full sweep when lib/rematch.ts
 * calls for one; otherwise only what changed since the last run (a case new or edited, or newly followed, is scored
 * against everything; the rest only against the cases that changed). Writes the matches store and returns what is
 * worth a notice: strong matches not seen before, and pairs where another phone has just voted "could be".
 */
self.onmessage = async () => {
  const d = await db();
  const all = await d.getAll('cases');
  const votes = await d.getAll('votes');
  const pk = ((await d.get('kv', 'identity')) as { pk?: string } | undefined)?.pk ?? '';
  const min = ((await d.get('kv', 'settings')) as Partial<Settings> | undefined)?.minScore ?? DEFAULTS.minScore;
  const prev = (await d.get('kv', 'mstate')) as MatchState | undefined;
  const counts = tally(votes, pk);
  const others = tally(votes.filter((v) => v.au !== pk));
  const mineOrFollowed = all.filter((c) => (c.mine || c.watch) && c.st === 'A');
  const now = Date.now();
  const p = plan(prev, all, mineOrFollowed.map((c) => c.id), min, votesFingerprint(votes), now);
  const prevFol = new Set(prev?.fol ?? []);
  const changed = all.filter((c) => p.dirty.has(c.id));
  const tx = d.transaction('matches', 'readwrite');
  const store = tx.objectStore('matches');
  const fresh: Fresh[] = [];
  for (const c of mineOrFollowed) {
    const whole = needsAll(p, c.id, prevFol);
    if (!whole && !changed.length && !p.gone.size) continue; // nothing it could be compared with changed
    const stored = await store.index('a').getAll(c.id);
    const old = new Map(stored.map((m) => [m.b, m]));
    const found = candidates(c, whole ? all : changed, min, LIMIT, counts, now);
    const rows: MatchRow[] = [];
    const news: Fresh[] = [];
    for (const r of found) {
      const prevRow = old.get(r.b.id);
      const pair = c.id < r.b.id ? `${c.id}|${r.b.id}` : `${r.b.id}|${c.id}`;
      const uo = others.get(pair)?.up ?? 0;
      const voted = !!prevRow && !prevRow.no && uo > (prevRow.uo ?? 0);
      const row: MatchRow = {
        a: c.id, b: r.b.id, score: r.score, reasons: r.reasons, km: r.km, days: r.days,
        at: prevRow?.at ?? now, seen: voted ? 0 : prevRow?.seen ?? 0, no: prevRow?.no ?? 0,
        rank: r.rank, up: r.up, down: r.down, uo,
      };
      rows.push(row);
      if (!prevRow && r.rank >= Math.max(NOTIFY_FROM, min)) news.push(row);
      else if (voted) news.push({ ...row, voted: 1 });
    }
    // The case's best LIMIT, old rows that still hold and new ones together. A discarded pair stays discarded even if
    // it drops out for a while (score dips, edits).
    const { put, del, keep } = mergeRows(stored, rows, p, whole, LIMIT);
    for (const r of put) await store.put(r);
    for (const b of del) await store.delete([c.id, b]);
    fresh.push(...news.filter((f) => keep.has(f.b)));
  }
  await tx.done;
  await d.put('kv', p.next, 'mstate');
  (self as unknown as Worker).postMessage({ fresh, total: mineOrFollowed.length });
};
