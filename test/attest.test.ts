import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const kv = new Map<string, unknown>();
const authors = new Set<string>();
vi.mock('../src/lib/db', () => ({
  kvGet: async (k: string, d: unknown) => (kv.has(k) ? kv.get(k) : d),
  kvSet: async (k: string, v: unknown) => void kv.set(k, v),
  changed: () => {},
  db: async () => ({ getKeyFromIndex: async (_s: string, _i: string, au: string) => (authors.has(au) ? 'x' : undefined) }),
}));
const fx = JSON.parse(readFileSync(new URL('./fixtures/site-attestation.json', import.meta.url), 'utf8'));
vi.mock('../src/lib/config', async () => ({ ...(await vi.importActual<object>('../src/lib/config')), MODERATION_ROOT: fx.root }));
const A = await import('../src/lib/attest');
const NOW = 1765000600000;

describe('site attestations', () => {
  it('verifies one signed by misionmascota.org (AppModerationKey, PHP)', async () => {
    expect(await A.checkAtt(fx.att, NOW, fx.root)).toMatchObject({ verified: 3, reunited: 1 });
  });
  it('refuses a changed count, another root, an expired one, or one shaped like a removal', async () => {
    expect(await A.checkAtt({ ...fx.att, verified: 30 }, NOW, fx.root)).toBeNull();
    expect(await A.checkAtt(fx.att, NOW, 'A'.repeat(43))).toBeNull();
    expect(await A.checkAtt(fx.att, fx.att.until + 1, fx.root)).toBeNull();
    expect(await A.checkAtt({ ...fx.att, member: 'x' }, NOW, fx.root)).toBeNull();
    expect(await A.checkAtt({ ...fx.att, reunited: 4 }, NOW, fx.root)).toBeNull();
  });
  it('is kept only for authors held here, newest first', async () => {
    kv.clear();
    expect(await A.applyAtts([fx.att], 'me', NOW)).toBe(0);
    authors.add(fx.att.pk);
    expect(await A.applyAtts([fx.att], 'me', NOW)).toBe(1);
    expect(await A.applyAtts([fx.att], 'me', NOW)).toBe(0); // same one
    expect(Object.keys(await A.loadAtts())).toEqual([fx.att.pk]);
    await A.gcAtts(new Set(), NOW);
    expect(await A.loadAtts()).toEqual({});
  });
});
