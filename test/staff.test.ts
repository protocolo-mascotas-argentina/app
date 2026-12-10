import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fromB64url } from '../src/lib/bytes';

const kv = new Map<string, unknown>();
vi.mock('../src/lib/db', () => ({
  kvGet: async (k: string, d: unknown) => (kv.has(k) ? kv.get(k) : d),
  kvSet: async (k: string, v: unknown) => void kv.set(k, v),
}));
const S = await import('../src/lib/staff');

type Call = { url: string; body: Record<string, unknown> };
let calls: Call[] = [];
function answer(status: number, body: unknown = {}) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(init.body as string) });
    return new Response(JSON.stringify(body), { status });
  }));
}

async function verifies(c: Call, action: string, fields: string[]) {
  const msg = ['mm-app-case/1', action, c.body.au, String(c.body.t), ...fields].join('\n');
  const key = await crypto.subtle.importKey('raw', fromB64url(c.body.au as string), { name: 'Ed25519' }, false, ['verify']);
  return crypto.subtle.verify('Ed25519', key, fromB64url(c.body.sig as string), new TextEncoder().encode(msg));
}

beforeEach(() => {
  kv.clear();
  calls = [];
});

describe('staff link', () => {
  it('links with a fresh non-extractable key, signing the code and the name', async () => {
    answer(201, { name: 'Moto', user: 'Ana' });
    const link = await S.linkStaff('abcd-2345', '  Moto ');
    expect(calls[0].url).toMatch(/\/app-staff\/link$/);
    expect(calls[0].body).toMatchObject({ code: 'ABCD2345', name: 'Moto' });
    expect(await verifies(calls[0], 'staff-link', ['ABCD2345', 'Moto'])).toBe(true);
    expect(link).toMatchObject({ user: 'Ana', name: 'Moto', pk: calls[0].body.au });
    expect(link.priv.extractable).toBe(false);
    expect((await S.loadStaff())?.pk).toBe(link.pk);
  });

  it('checks the code shape before asking, and keeps nothing when the site refuses', async () => {
    answer(201);
    await expect(S.linkStaff('ABC0', 'Moto')).rejects.toThrow(/8 letras/);
    await expect(S.linkStaff('ABCD2345', ' ')).rejects.toThrow(/nombre/);
    expect(calls).toHaveLength(0);
    answer(422, { errors: { code: ['El código no sirve: pedí uno nuevo.'] } });
    await expect(S.linkStaff('ABCD2345', 'Moto')).rejects.toThrow('El código no sirve: pedí uno nuevo.');
    expect(await S.loadStaff()).toBeNull();
  });

  it('forgets the link when the site says it no longer stands', async () => {
    answer(201, { name: 'Moto', user: 'Ana' });
    await S.linkStaff('ABCD2345', 'Moto');
    answer(200, { name: 'Moto', user: 'Ana María' });
    expect((await S.checkStaff())?.user).toBe('Ana María');
    expect(await verifies(calls[1], 'staff-me', [])).toBe(true);
    answer(200, { name: 'Moto', user: 'Ana María', staff: false, skips_review: false, why_not: 'Verificá el e-mail.' });
    expect(await S.checkStaff()).toMatchObject({ staff: false, skips: false, whyNot: 'Verificá el e-mail.' });
    answer(401, { message: 'Este teléfono no está vinculado a ninguna cuenta.' });
    await expect(S.checkStaff()).rejects.toMatchObject({ gone: true });
    expect(await S.loadStaff()).toBeNull();
  });

  it('keeps the link on other errors', async () => {
    answer(201, { name: 'Moto', user: 'Ana' });
    await S.linkStaff('ABCD2345', 'Moto');
    answer(500);
    await expect(S.checkStaff()).rejects.toMatchObject({ gone: false });
    expect(await S.loadStaff()).not.toBeNull();
  });

  it('unlinks on the site and forgets here, even offline', async () => {
    answer(201, { name: 'Moto', user: 'Ana' });
    await S.linkStaff('ABCD2345', 'Moto');
    answer(200, { status: 'unlinked' });
    expect(await S.unlinkStaff()).toEqual({ remote: true });
    expect(await verifies(calls[1], 'staff-unlink', [])).toBe(true);
    expect(await S.loadStaff()).toBeNull();

    answer(201, { name: 'Moto', user: 'Ana' });
    await S.linkStaff('ABCD2345', 'Moto');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    expect(await S.unlinkStaff()).toEqual({ remote: false });
    expect(await S.loadStaff()).toBeNull();
  });
});

describe('staff review', () => {
  it('signs the page and the verdict, and reports who got there first', async () => {
    answer(201, { name: 'Moto', user: 'Ana' });
    await S.linkStaff('ABCD2345', 'Moto');
    answer(200, { items: [{ id: 7 }], page: 1, more: false, total: 1 });
    expect((await S.fetchQueue(1)).total).toBe(1);
    expect(await verifies(calls[1], 'staff-queue', ['1'])).toBe(true);

    answer(200, { status: 'rejected' });
    await S.reviewSighting(7, 'reject', 'spam');
    expect(calls[2].body).toMatchObject({ id: 7, verdict: 'reject', reason: 'spam' });
    expect(await verifies(calls[2], 'staff-act', ['7', 'reject', 'spam'])).toBe(true);

    answer(200, { status: 'approved' });
    await S.reviewSighting(8, 'approve');
    expect(calls[3].body.reason).toBeUndefined();
    expect(await verifies(calls[3], 'staff-act', ['8', 'approve', ''])).toBe(true);

    answer(409, { message: 'Ya estaba revisado.', status: 'approved', by: 'Beto' });
    await expect(S.reviewSighting(8, 'approve')).rejects.toMatchObject({ status: 'approved', by: 'Beto' });
    await expect(S.reviewSighting(9, 'reject')).rejects.toThrow(/por qué/);
  });

  it('keeps the link when the account is not staff, and forgets it when unlinked', async () => {
    answer(201, { name: 'Moto', user: 'Ana', staff: true });
    await S.linkStaff('ABCD2345', 'Moto');
    answer(403, { message: 'Tu cuenta ya no es del equipo de misionmascota.org.' });
    await expect(S.fetchQueue()).rejects.toMatchObject({ gone: false });
    expect(await S.loadStaff()).toMatchObject({ staff: false });
    answer(401, { message: 'Este teléfono no está vinculado a ninguna cuenta.' });
    await expect(S.fetchQueue()).rejects.toMatchObject({ gone: true });
    expect(await S.loadStaff()).toBeNull();
  });

  it('co-signs a message with the account key when linked', async () => {
    expect(await S.cosign(new TextEncoder().encode('x'))).toBeNull();
    answer(201, { name: 'Moto', user: 'Ana' });
    const link = await S.linkStaff('ABCD2345', 'Moto');
    const msg = new TextEncoder().encode('mm-app-case/1\nsighting\nPK\n1\na\nb');
    const c = await S.cosign(msg);
    expect(c?.ak).toBe(link.pk);
    const key = await crypto.subtle.importKey('raw', fromB64url(link.pk), { name: 'Ed25519' }, false, ['verify']);
    expect(await crypto.subtle.verify('Ed25519', key, fromB64url(c!.asig), msg)).toBe(true);
  });
});
