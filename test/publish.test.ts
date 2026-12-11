import { describe, expect, it } from 'vitest';
import { canPublish, caseDocument, MIN_PHOTOS, publishGaps, publishProblems, sha256Hex, signedMessage, siteNudge, STORY_MIN, type Publication } from '../src/lib/publish';
import { fichaId, linkedImportIds } from '../src/lib/linked';
import { toB64url } from '../src/lib/bytes';
import { MM_AUTHOR } from '../src/lib/wire';
import type { PetCase } from '../src/lib/types';

const base = (o: Partial<PetCase> = {}): PetCase => ({
  id: '01JAAAAAAAAAAAAAAAAAAAAAAA', kind: 'L', st: 'A', sp: 'D', name: 'Toby', sex: 'M', size: 3, coat: 1, pat: null,
  colors: ['#000000'], breed: null, desc: 'Se escapó por el portón el domingo a la tarde, tiene miedo.', date: '2026-12-01',
  state: 'Buenos Aires', city: 'Lanús', zone: null, lat: -34.705, lng: -58.391,
  photo: new Uint8Array([1, 2, 3]), pd: null, photoUrl: null, hd: null, hdd: null, hdUrl: null, ph: null, contact: 'IG @toby',
  url: null, v: 1, t: 1765000000000, exp: 1775000000000, au: 'me', sig: null,
  hops: 0, src: 'me', mine: 1, watch: 0, rx: 0, gal: [shot(1), shot(2)], ...o,
});
function shot(n: number) {
  return { d: new Uint8Array(16).fill(n), hd: null, ph: String(n).repeat(16) };
}
const pub = (o: Partial<Publication> = {}): Publication => ({
  status: 'pending', email: 'a••@example.com', resends_left: 3, code_expires_at: null, failure: null, pet_id: null, url: null,
  post_status: null, token: 'tok', ...o,
});

describe('publishing a case on misionmascota.org', () => {
  it('only offers my own lost and found cases', () => {
    expect(canPublish(base())).toBe(true);
    expect(canPublish(base({ kind: 'F' }))).toBe(true);
    expect(canPublish(base({ kind: 'S' }))).toBe(false);
    expect(canPublish(base({ mine: 0, src: 'peer' }))).toBe(false);
    expect(canPublish(base({ src: 'mm', mine: 1 }))).toBe(false);
  });

  it('says what the site would refuse before sending', () => {
    expect(publishProblems(base())).toEqual([]);
    const problems = publishProblems(base({ photo: null, gal: null, name: null, desc: 'corto', state: null, city: null, lat: null, size: null, sex: 'U' }));
    expect(problems).toHaveLength(7);
    expect(problems.join(' ')).toContain(String(STORY_MIN));
    expect(publishProblems(base({ kind: 'F', name: null }))).toEqual([]);
  });

  it('asks for at least three photos, lost or found, and says how many more', () => {
    expect(MIN_PHOTOS).toBe(3);
    for (const kind of ['L', 'F'] as const) {
      const one = publishGaps(base({ kind, gal: null }));
      expect(one).toHaveLength(1);
      expect(one[0]).toMatchObject({ field: 'photos', short: '2 fotos más' });
      expect(publishGaps(base({ kind, gal: [shot(1)] }))[0].short).toBe('1 foto más');
      expect(publishGaps(base({ kind, photo: null, gal: null }))[0].short).toBe('3 fotos');
      expect(publishGaps(base({ kind }))).toEqual([]);
    }
  });

  it('points each gap at its field in the form', () => {
    const gaps = publishGaps(base({ gal: null, name: ' ', sex: 'U', size: null, desc: null, state: null, city: null }));
    expect(gaps.map((g) => g.field)).toEqual(['photos', 'name', 'traits', 'sex', 'desc', 'state', 'city']);
    expect(gaps.every((g) => g.text && g.short)).toBe(true);
  });

  it('reminds about my open case until it is on the site', () => {
    expect(siteNudge(base({ city: null }), null, true)).toMatchObject({ kind: 'missing', gaps: [{ field: 'city' }] });
    expect(siteNudge(base(), null, true)).toEqual({ kind: 'ready' });
    expect(siteNudge(base(), null, false)).toBeNull(); // the site takes no cases now: nothing to offer
    expect(siteNudge(base(), pub(), false)).toEqual({ kind: 'code', email: 'a••@example.com' }); // already sent: still say so
    expect(siteNudge(base(), pub({ status: 'failed', failure: 'Sin foto' }), true)).toEqual({ kind: 'failed', why: 'Sin foto' });
    expect(siteNudge(base(), pub({ status: 'published', pet_id: 1 }), true)).toBeNull();
    expect(siteNudge(base({ st: 'R' }), null, true)).toBeNull();
    expect(siteNudge(base({ kind: 'S' }), null, true)).toBeNull();
    expect(siteNudge(base({ mine: 0, src: 'peer' }), null, true)).toBeNull();
  });

  it('asks more than saving on the phone does', () => {
    expect(publishProblems(base({ city: null }))).toHaveLength(1); // the saved location is not enough: the site lists by locality
    expect(publishProblems(base({ city: '  ' }))).toHaveLength(1);
    expect(publishProblems(base({ colors: [] }))).toHaveLength(1);
    expect(publishProblems(base({ size: null }))).toHaveLength(1);
    expect(publishProblems(base({ sex: 'U' }))).toHaveLength(1); // an owner knows the sex
    expect(publishProblems(base({ kind: 'F', name: null, sex: 'U' }))).toEqual([]); // a finder may not
  });

  it('sends the traits in MEIDAM-AR codes and nothing about contacts or the phone', () => {
    const doc = caseDocument(base({ kind: 'F', name: 'Ignored', collar: 'Y', idtag: 'N', zone: null }));
    expect(doc).toMatchObject({ id: '01JAAAAAAAAAAAAAAAAAAAAAAA', kind: 'F', sp: 'D', sex: 'M', size: 3, colors: ['#000000'], collar: 'Y', idtag: 'N' });
    expect(doc).not.toHaveProperty('name');
    expect(doc).not.toHaveProperty('zone');
    expect(doc).not.toHaveProperty('contact');
    expect(doc).not.toHaveProperty('au');
    expect(doc).not.toHaveProperty('photo');
  });

  it('signs the same lines the site checks', async () => {
    expect(signedMessage('close', 'KEY', 42, ['01J', 'R'])).toBe('mm-app-case/1\nclose\nKEY\n42\n01J\nR');
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('produces a signature the site verifies (vector shared with AppCaseSignatureTest)', async () => {
    const seed = new Uint8Array(32).fill(7);
    const pkcs8 = new Uint8Array([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20, ...seed]);
    const priv = await crypto.subtle.importKey('pkcs8', pkcs8, { name: 'Ed25519' }, true, ['sign']);
    const jwk = await crypto.subtle.exportKey('jwk', priv);
    const au = jwk.x!;
    const message = signedMessage('close', au, 1765000000000, ['01JAAAAAAAAAAAAAAAAAAAAAAA', 'R']);
    const sig = toB64url(new Uint8Array(await crypto.subtle.sign('Ed25519', priv, new TextEncoder().encode(message))));
    expect(au).toBe('6kpsY-KcUgq-9VB7Ey7F-ZVHdq6-vnuSQh7qaRRG0iw');
    expect(sig).toBe('XahbjFBCsHbb6Np0Yq9YYdc4knBM3iznjZeY-XjuT5x7m3UbxjGgwWA1jneVGoQmPiIGG7sbHcz_DGrLet2vBA');
  });
});

describe('the site copy of a published phone case', () => {
  it('reads the post id from a post address', () => {
    expect(fichaId('https://misionmascota.org/mascota/ficha/123')).toBe('123');
    expect(fichaId('https://www.misionmascota.org/mascota/ficha/9?from=app')).toBe('9');
    expect(fichaId('https://misionmascota.org/mascota/ficha/12abc')).toBeNull();
    expect(fichaId('https://evil.example/mascota/ficha/1')).toBeNull();
    expect(fichaId(null)).toBeNull();
  });

  it('marks the import of a post some phone case already is, never from site imports themselves', () => {
    const linked = linkedImportIds([
      { au: 'phone-key', url: 'https://misionmascota.org/mascota/ficha/5' },
      { au: MM_AUTHOR, url: 'https://misionmascota.org/mascota/ficha/6' },
      { au: 'phone-key', url: null },
    ]);
    expect([...linked]).toEqual(['mm:5']);
  });
});
