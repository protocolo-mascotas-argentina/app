/**
 * How many phones hold my open cases (docs/stats.md, "Reach shown to the family"), from the weekly held sets the
 * stats reports carry. Display only: the counts are unsigned estimates, so they never light or bump anything.
 *
 * - Asked once a day, about my own open cases only (≤ 50, newest first), hashed like the reports. No stats ID.
 * - Follows the stats switch: off asks nothing, and turning it off forgets the cache (kv `stats:reach`).
 * - `now` is the last complete ISO week; the site answers null below 3 phones, and for cases it never saw.
 * - Milestones (10, 25, 50…) are told once per case (kv `stats:milestones`), never for a drop.
 */
import { kvGet as kvRaw, kvSet } from './db';
import { fromB64url } from './bytes';
import { MM_API } from './mm';
import { siteConfig } from './publish';
import { REACH_KEY, hashId, statsOn, wasTold } from './stats';
import type { PetCase } from './types';

export const MAX_REACH = 50; // AppStats::MAX_REACH
export const MILESTONES = [10, 25, 50, 100, 250, 500];
const EVERY = 24 * 60 * 60_000;
const TOLD = 'stats:milestones';

export interface Reach {
  now: number;
  prev: number | null;
  ever: number;
}
export interface ReachCache {
  week: string;
  at: number;
  reach: Record<string, Reach>; // by case ID
}

const kvGet = async <T>(key: string, fallback: T): Promise<T> => (await kvRaw<T | null>(key, fallback)) ?? fallback;
export const loadReach = () => kvGet<ReachCache | null>(REACH_KEY, null);

/** My open cases the site could know, newest first, capped. */
export const askable = (cases: PetCase[]) =>
  cases
    .filter((c) => c.mine && c.st === 'A')
    .sort((a, b) => b.t - a.t)
    .slice(0, MAX_REACH);

/** Asks the site about my open cases, at most once a day unless forced. Returns the cache (old one when skipped). */
export async function pullReach(cases: PetCase[], force = false, now = Date.now()): Promise<ReachCache | null> {
  const cached = await loadReach();
  if (!statsOn() || !(await wasTold())) return cached;
  if (!force && cached && now - cached.at < EVERY) return cached;
  const mine = askable(cases);
  if (!mine.length) return cached;
  const cfg = await siteConfig();
  if (!cfg?.stats || !cfg.stats_salt?.s) return cached;
  const salt = fromB64url(cfg.stats_salt.s);
  const byHash = new Map<string, string>();
  for (const c of mine) byHash.set(await hashId(salt, c.id), c.id);
  const res = await fetch(`${MM_API}/app-stats/reach`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ salt: cfg.stats_salt.id, h: [...byHash.keys()] }),
  });
  if (!res.ok) throw new Error(`reach: HTTP ${res.status}`);
  const body = (await res.json()) as { week?: string; reach?: Record<string, Reach | null> };
  if (!statsOn()) return null; // turned off meanwhile
  const reach: Record<string, Reach> = {};
  for (const [h, r] of Object.entries(body.reach ?? {})) {
    const id = byHash.get(h);
    if (id && r && Number.isInteger(r.now) && r.now > 0) reach[id] = { now: r.now, prev: r.prev ?? null, ever: r.ever ?? r.now };
  }
  const out: ReachCache = { week: body.week ?? '', at: now, reach };
  await kvSet(REACH_KEY, out);
  return out;
}

/** The highest milestone each case passed that was not told yet. */
export function newMilestones(reach: Record<string, Reach>, told: Record<string, number>): [string, number][] {
  const out: [string, number][] = [];
  for (const [id, r] of Object.entries(reach)) {
    const m = MILESTONES.filter((x) => r.now >= x).at(-1);
    if (m && m > (told[id] ?? 0)) out.push([id, m]);
  }
  return out;
}

/** Tells each new milestone once (notification, else `say`). Returns what was told. */
export async function tellMilestones(reach: Record<string, Reach>, cases: PetCase[], say: (text: string, id: string) => void): Promise<[string, number][]> {
  const told = await kvGet<Record<string, number>>(TOLD, {});
  const fresh = newMilestones(reach, told);
  if (!fresh.length) return [];
  for (const [id, m] of fresh) told[id] = m;
  await kvSet(TOLD, told);
  const byId = new Map(cases.map((c) => [c.id, c]));
  const reg = typeof Notification !== 'undefined' && Notification.permission === 'granted' ? await navigator.serviceWorker?.getRegistration() : undefined;
  for (const [id, m] of fresh.slice(0, 3)) {
    const name = byId.get(id)?.name?.trim();
    const text = `${name ? `El caso de ${name}` : 'Tu caso'} ya está guardado en unos ${m} teléfonos. ¡Seguí compartiendo!`;
    if (reg) await reg.showNotification('Tu caso circula', { body: text, icon: './icons/icon-192.png', tag: `reach|${id}`, data: { url: `./#/caso/${encodeURIComponent(id)}` } });
    else say(text, id);
  }
  return fresh;
}

/** "+12" when it grew since the week before, else ''. */
export const growth = (r: Reach) => (r.prev !== null && r.now > r.prev ? `+${r.now - r.prev}` : '');
