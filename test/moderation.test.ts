import { describe, expect, it, vi } from 'vitest';
import { toB64url } from '../src/lib/bytes';
import type { PetCase } from '../src/lib/types';

vi.mock('../src/lib/db', () => ({ kvGet: async (_k: string, d: unknown) => d, kvSet: async () => {}, changed: () => {}, db: async () => ({}), deleteCase: async () => {}, getBlob: async () => null }));

const { certMessage, checkTomb, indexTombs, isRemoved, pruneTombs, tombMessage, reportDocument } = await import('../src/lib/moderation');

const pair = async () => {
  const p = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  return { pk: toB64url(new Uint8Array(await crypto.subtle.exportKey('raw', p.publicKey))), priv: p.privateKey };
};
const signText = async (k: CryptoKey, s: string) => toB64url(new Uint8Array(await crypto.subtle.sign('Ed25519', k, new TextEncoder().encode(s))));

const root = await pair();
const op = await pair();
const now = Date.now();
const cert = { from: now - 1000, until: now + 1e10, sig: await signText(root.priv, certMessage(op.pk, now - 1000, now + 1e10)) };
const AU = toB64url(new Uint8Array(32).fill(5));

async function tomb(o: Record<string, unknown> = {}, signer = op.priv) {
  const x = { kind: 'c', target: '01JFAAAAAAAAAAAAAAAAAAAAAA', au: AU, reason: 'inappropriate', t: now, until: now + 1e9, op: op.pk, ...o };
  return { ...x, sig: await signText(signer, tombMessage(x as never)), cert };
}

describe('tombstones', () => {
  it('accepts one the certified key signed, under the root', async () => {
    expect(await checkTomb(await tomb(), now, root.pk)).toMatchObject({ kind: 'c', target: '01JFAAAAAAAAAAAAAAAAAAAAAA', au: AU });
    expect(await checkTomb(await tomb({ kind: 'p', target: 'ab'.repeat(16) }), now, root.pk)).not.toBeNull();
    expect(await checkTomb(await tomb({ kind: 'a', target: AU, au: null }), now, root.pk)).not.toBeNull();
  });
  it('refuses another root, an uncertified signer, changed fields, an expired one or one outside the certificate', async () => {
    const other = await pair();
    expect(await checkTomb(await tomb(), now, other.pk)).toBeNull();
    expect(await checkTomb(await tomb({}, other.priv), now, root.pk)).toBeNull();
    expect(await checkTomb({ ...(await tomb()), target: '01JFBBBBBBBBBBBBBBBBBBBBBB' }, now, root.pk)).toBeNull();
    expect(await checkTomb(await tomb({ until: now - 1 }), now, root.pk)).toBeNull();
    expect(await checkTomb(await tomb({ t: now - 5000 }), now, root.pk)).toBeNull(); // before the certificate
    expect(await checkTomb(await tomb({ kind: 'p', target: 'not-a-digest' }), now, root.pk)).toBeNull();
    expect(await checkTomb(await tomb(), now, '')).toBeNull(); // a build with no root obeys nothing
  });
  it('removes by case, author or any photo digest, never site posts', () => {
    const idx = indexTombs({
      a: { kind: 'c', target: 'X' } as never,
      b: { kind: 'a', target: 'BAD' } as never,
      c: { kind: 'p', target: '0f'.repeat(16) } as never,
    });
    const c = (o: Partial<PetCase>) => ({ id: 'Y', au: 'ok', pd: null, hdd: null, gal: null, ...o }) as PetCase;
    expect(isRemoved(c({ id: 'X' }), idx)).toBe(true);
    expect(isRemoved(c({ au: 'BAD' }), idx)).toBe(true);
    expect(isRemoved(c({ gal: [{ d: new Uint8Array(16), hd: new Uint8Array(16).fill(15), ph: '' }] }), idx)).toBe(true);
    expect(isRemoved(c({ pd: new Uint8Array(16).fill(1) }), idx)).toBe(false);
    expect(isRemoved(c({ id: 'X', au: 'misionmascota.org' }), idx)).toBe(false);
  });
  it('forgets expired ones', () => {
    expect(Object.keys(pruneTombs({ a: { until: now + 1, t: 1 } as never, b: { until: now - 1, t: 2 } as never }, now))).toEqual(['a']);
  });
});

describe('report document', () => {
  it('carries what the reporter saw: author, version, contact', () => {
    const doc = reportDocument({ id: 'X', au: AU, v: 4, kind: 'F', sp: 'D', name: 'Firulais', sex: 'M', colors: [], contact: 'IG @x', links: [], url: null, date: '2026-12-01' } as unknown as PetCase);
    expect(doc).toMatchObject({ id: 'X', au: AU, v: 4, name: 'Firulais', contact: 'IG @x' });
    expect(doc).not.toHaveProperty('links');
  });
});

describe('compatibility with the site', () => {
  it('verifies a tombstone signed by misionmascota.org (AppModerationKey, PHP)', async () => {
    const { readFileSync } = await import('node:fs');
    const fx = JSON.parse(readFileSync(new URL('./fixtures/site-tombstone.json', import.meta.url), 'utf8'));
    expect(await checkTomb(fx.tomb, 1765000600000, fx.root)).toMatchObject({ kind: 'p', reason: 'scam' });
    expect(await checkTomb({ ...fx.tomb, reason: 'spam' }, 1765000600000, fx.root)).toBeNull();
  });
});
