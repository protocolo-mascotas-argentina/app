import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PetCase } from '../src/lib/types';

const kv = new Map<string, unknown>();
vi.mock('../src/lib/db', () => ({
  kvGet: async (k: string, d: unknown) => (kv.has(k) ? structuredClone(kv.get(k)) : d),
  kvSet: async (k: string, v: unknown) => void kv.set(k, v),
  changed: () => {},
  db: async () => ({ get: async () => undefined, getAll: async () => [] }),
}));
const SALT = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
vi.mock('../src/lib/publish', () => ({ siteConfig: async () => ({ stats: true, stats_salt: { id: '2026', s: SALT } }) }));
vi.mock('../src/lib/attest', () => ({ loadMyAtt: async () => null }));
vi.mock('../src/lib/contacts', () => ({ loadContacts: async () => ({}) }));
vi.mock('../src/lib/version', () => ({ VERSION: '9.9.9' }));
vi.mock('../src/lib/mm', () => ({ MM_API: 'https://mm.test/api/v1' }));

const S = await import('../src/lib/stats');
const R = await import('../src/lib/reach');

const c = (id: string, o: Partial<PetCase> = {}) => ({ id, kind: 'L', st: 'A', src: 'me', mine: 1, t: 1, ...o }) as PetCase;
const ID = '01JA0000000000000000000000'; // hashes to WeowKqmMwFg under SALT (pinned on the site too)

let calls: { url: string; body: { salt: string; h: string[] } }[] = [];
const answer = (reach: Record<string, unknown>) =>
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify({ week: '2026-W49', reach }), { status: 200 });
  });

beforeEach(async () => {
  kv.clear();
  calls = [];
  await S.setStatsOn(true);
  await S.markTold();
});

describe('reach', () => {
  it('asks about my open cases only, hashed, and keeps what came back by case', async () => {
    answer({ WeowKqmMwFg: { now: 12, prev: 7, ever: 20 } });
    const r = await R.pullReach([c(ID), c('other', { mine: 0 }), c('closed', { st: 'R' })], false, 1000);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://mm.test/api/v1/app-stats/reach');
    expect(calls[0].body).toEqual({ salt: '2026', h: ['WeowKqmMwFg'] });
    expect(r?.reach).toEqual({ [ID]: { now: 12, prev: 7, ever: 20 } });
    expect(R.growth(r!.reach[ID])).toBe('+5');
  });

  it('asks once a day unless forced, and nothing while off or before the notice', async () => {
    answer({});
    await R.pullReach([c(ID)], false, 1000);
    await R.pullReach([c(ID)], false, 2000);
    expect(calls).toHaveLength(1);
    await R.pullReach([c(ID)], true, 3000);
    expect(calls).toHaveLength(2);
    await S.setStatsOn(false);
    expect(kv.get(S.REACH_KEY)).toBeNull(); // off forgets the cache
    await R.pullReach([c(ID)], true, 4000);
    expect(calls).toHaveLength(2);
    await S.setStatsOn(true);
    kv.set('stats:told', false);
    await R.pullReach([c(ID)], true, 5000);
    expect(calls).toHaveLength(2);
  });

  it('skips null answers and shows no growth without a week before', async () => {
    answer({ WeowKqmMwFg: null });
    expect((await R.pullReach([c(ID)], true))?.reach).toEqual({});
    expect(R.growth({ now: 5, prev: null, ever: 5 })).toBe('');
    expect(R.growth({ now: 5, prev: 9, ever: 9 })).toBe('');
  });

  it('tells each milestone once, the highest passed, never a drop', async () => {
    expect(R.newMilestones({ a: { now: 9, prev: null, ever: 9 } }, {})).toEqual([]);
    expect(R.newMilestones({ a: { now: 30, prev: null, ever: 30 } }, {})).toEqual([['a', 25]]);
    expect(R.newMilestones({ a: { now: 30, prev: null, ever: 30 } }, { a: 25 })).toEqual([]);
    expect(R.newMilestones({ a: { now: 12, prev: null, ever: 40 } }, { a: 25 })).toEqual([]);

    const said: string[] = [];
    const reach = { [ID]: { now: 55, prev: 40, ever: 60 } };
    expect(await R.tellMilestones(reach, [c(ID, { name: 'Toby' })], (t) => said.push(t))).toEqual([[ID, 50]]);
    expect(await R.tellMilestones(reach, [c(ID)], (t) => said.push(t))).toEqual([]);
    expect(said).toEqual(['El caso de Toby ya está guardado en unos 50 teléfonos. ¡Seguí compartiendo!']);
  });
});
