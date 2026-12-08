import { describe, expect, it } from 'vitest';
import { cborEncode } from '../src/lib/codec';
import { fromB64url, toB64url } from '../src/lib/bytes';
import { fromKnockWire, knockKey, knockTuple, type Knock } from '../src/lib/knocks';
import { fromRelayWire, toRelayWire } from '../src/lib/relay';
import { signedMessage } from '../src/lib/publish';

describe('knocks through misionmascota.org', () => {
  it('hands over the tuple exactly as signed, and what comes back verifies like a peer knock', async () => {
    const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const au = toB64url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
    const now = Date.now();
    const x = { c: '01KBXQ3M7Z8Y6W5V4T3S2R1Q0P', re: null, t: now, au, box: new Uint8Array(80).fill(9) };
    const sig = new Uint8Array(await crypto.subtle.sign('Ed25519', pair.privateKey, cborEncode(knockTuple(x)) as Uint8Array<ArrayBuffer>));
    const knock: Knock = { ...x, k: knockKey(x), sig, mine: 1, seen: 1, rx: now, body: null };

    const w = toRelayWire(knock);
    // The site verifies the signature over these very bytes (KnockRelay::parse).
    expect(await crypto.subtle.verify('Ed25519', pair.publicKey, sig, fromB64url(w.t))).toBe(true);

    const back = await fromKnockWire(fromRelayWire(w), now);
    expect(back?.k).toBe(knock.k);
    expect(back?.box).toEqual(knock.box);

    // A site that changed one byte gets the knock refused on the phone.
    const bad = fromB64url(w.t);
    bad[bad.length - 1] ^= 1;
    expect(await fromKnockWire(fromRelayWire({ ...w, t: toB64url(bad) }), now)).toBeNull();
    expect(fromRelayWire({ t: '!!', s: w.s })).toBeNull();
  });

  it('signs the fetch the way the site checks it', () => {
    expect(signedMessage('relay-pull', 'K', 5, ['12', 'A,B'])).toBe('mm-app-case/1\nrelay-pull\nK\n5\n12\nA,B');
  });
});
