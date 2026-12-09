import { describe, expect, it, vi } from 'vitest';
import { toB64url } from '../src/lib/bytes';

vi.mock('../src/lib/db', () => ({ kvGet: async (_k: string, d: unknown) => d, kvSet: async () => {} }));
const { capContacts, cleanContact, levelOf, mergeContacts, nameOf, shortCode, verifyCode, withContact, MAX_CONTACTS, NAME_MAX } = await import('../src/lib/contacts');

const key = (n: number) => toB64url(new Uint8Array(32).fill(n));
const A = key(1), B = key(2);

describe('verification code', () => {
  it('is 16 digits in groups of four, steady per key, different across keys', () => {
    expect(verifyCode(A)).toMatch(/^\d{4} \d{4} \d{4} \d{4}$/);
    expect(verifyCode(A)).toBe(verifyCode(A));
    expect(verifyCode(A)).not.toBe(verifyCode(B));
    expect(shortCode(A)).toBe(verifyCode(A).slice(0, 9));
  });
  it('does not follow the key prefix: same first characters, different code', () => {
    const x = new Uint8Array(32).fill(7), y = x.slice();
    y[31] = 8;
    expect(toB64url(x).slice(0, 10)).toBe(toB64url(y).slice(0, 10));
    expect(verifyCode(toB64url(x))).not.toBe(verifyCode(toB64url(y)));
  });
});

describe('contacts', () => {
  it('names show instead of the code; a name alone does not mean trust', () => {
    const all = withContact({}, A, { name: '  Ana del refugio  ' }, 10);
    expect(nameOf(A, all)).toBe('Ana del refugio');
    expect(nameOf(B, all)).toBe(`Persona ${shortCode(B)}`);
    expect(all[A].trust).toBe(0);
    expect(levelOf(all[A])).toBe('named');
  });
  it('ranks validation: verified over met over named', () => {
    expect(levelOf({ name: '', trust: 0, note: '', t: 1, met: 5 })).toBe('met');
    expect(levelOf({ name: 'x', trust: 0, note: '', t: 1, met: 5, verified: 6 })).toBe('verified');
    expect(levelOf(undefined)).toBeNull();
  });
  it('drops a contact left empty and trims long names', () => {
    let all = withContact({}, A, { name: 'x'.repeat(100) }, 1);
    expect(all[A].name).toHaveLength(NAME_MAX);
    all = withContact(all, A, { name: '' }, 2);
    expect(all[A]).toBeUndefined();
  });
  it('over the cap forgets keys only met before named ones', () => {
    const all: Record<string, ReturnType<typeof cleanContact> & object> = {};
    for (let i = 0; i < MAX_CONTACTS; i++) all[`k${i}`] = { name: `n${i}`, trust: 0, note: '', t: i + 100 };
    all.bare = { name: '', trust: 0, note: '', t: 999999, met: 5 };
    all.extra = { name: 'new', trust: 0, note: '', t: 1000000 };
    const out = capContacts(all);
    expect(Object.keys(out)).toHaveLength(MAX_CONTACTS);
    expect(out.bare).toBeUndefined();
    expect(out.extra).toBeDefined();
    expect(out.k0).toBeUndefined(); // then the oldest change
  });
  it('merges a backup: newer change per key wins, junk is ignored', () => {
    const mine = withContact({}, A, { name: 'Ana' }, 50);
    const out = mergeContacts(mine, {
      [A]: { name: 'Vieja', trust: 1, note: '', t: 10 },
      [B]: { name: 'Beto', trust: 1, note: 'vecino', t: 20, met: 'x' },
      'not-a-key': { name: 'x', t: 1 },
      [key(3)]: 'junk',
    });
    expect(out[A].name).toBe('Ana');
    expect(out[B]).toEqual({ name: 'Beto', trust: 1, note: 'vecino', t: 20 });
    expect(Object.keys(out)).toHaveLength(2);
  });
});
