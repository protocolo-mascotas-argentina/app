import { describe, expect, it, beforeAll } from 'vitest';
import { decode45, encode45 } from '../src/lib/base45';
import { bloomHas, makeBloom } from '../src/lib/bloom';
import { pack, unpack, cborEncode, cborDecode } from '../src/lib/codec';
import { Collector, toFrames } from '../src/lib/frames';
import { compactSdp, expandSdp, Inbox, sendAll } from '../src/lib/rtc';
import { checkBlobs, fitFile, readRequest, requestLink, type Request } from '../src/lib/sync';
import { extractBundle } from '../src/lib/bundle';
import { candidates, score, SHOW_FROM } from '../src/lib/match';
import { fromVoteWire, pairKey, tally, voteBoost, voteKey, voteTuple, type Vote } from '../src/lib/votes';
import { fromMM } from '../src/lib/mm';
import { tuple, toWire, photoDigest, fromWire, haveKey, peerHas, galleryTuple, traitsTuple, breedTuple, fosterTuple, linksTuple } from '../src/lib/wire';
import { ulid } from '../src/lib/ulid';
import { toB64url } from '../src/lib/bytes';
import type { PetCase } from '../src/lib/types';
import { boxTuple, newBoxKey, seal, unseal, useNoble, BOX_OVERHEAD } from '../src/lib/box';
import { href, normalize, parse, serialize } from '../src/lib/contact';
import { fromKnockWire, knockTuple, readBody, KNOCK_TTL, MAX_BOX } from '../src/lib/knocks';

const base = (o: Partial<PetCase> = {}): PetCase => ({
  id: ulid(), kind: 'L', st: 'A', sp: 'D', name: 'Toby', sex: 'M', size: 3, coat: 1, pat: 'S',
  colors: ['#FFFFFF', '#000000'], breed: null, desc: 'Collar rojo', date: '2026-12-01',
  state: 'Buenos Aires', city: 'Lanús', zone: null, lat: -34.705, lng: -58.391,
  photo: null, pd: null, photoUrl: null, hd: null, hdd: null, hdUrl: null, ph: null, contact: null, url: null,
  v: 1, t: 1765000000000, exp: 1775000000000, au: 'x', sig: null,
  hops: 0, src: 'me', mine: 1, watch: 0, rx: 0, ...o,
});

const randomBytes = (n: number) => {
  const b = new Uint8Array(n);
  for (let o = 0; o < n; o += 65536) crypto.getRandomValues(b.subarray(o, o + 65536));
  return b;
};

describe('base45', () => {
  it('round-trips every length and byte value', () => {
    for (let n = 0; n < 300; n++) {
      const b = crypto.getRandomValues(new Uint8Array(n));
      expect(decode45(encode45(b))).toEqual(b);
    }
    expect(encode45(new TextEncoder().encode('AB'))).toBe('BB8'); // RFC 9285 example
    expect(encode45(new TextEncoder().encode('Hello!!'))).toBe('%69 VD92EX0');
  });
  it('only uses QR alphanumeric characters', () => {
    expect(/^[0-9A-Z $%*+\-./:]*$/.test(encode45(crypto.getRandomValues(new Uint8Array(500))))).toBe(true);
  });
});

describe('bloom', () => {
  it('has no false negatives and few false positives', () => {
    const keys = Array.from({ length: 800 }, (_, i) => `case${i}@1`);
    const f = makeBloom(keys);
    expect(keys.every((k) => bloomHas(f, k))).toBe(true);
    let fp = 0;
    for (let i = 0; i < 10000; i++) if (bloomHas(f, `other${i}@1`)) fp++;
    expect(fp / 10000).toBeLessThan(0.03);
  });
  it('changes its false positives with the salt, so a skipped case gets sent next time', () => {
    const keys = Array.from({ length: 3000 }, (_, i) => `case${i}@1`);
    const others = Array.from({ length: 20000 }, (_, i) => `other${i}@1`);
    const a = makeBloom(keys, 32768, 1), b = makeBloom(keys, 32768, 2); // ~1% false positives each
    const fa = others.filter((k) => bloomHas(a, k));
    const both = fa.filter((k) => bloomHas(b, k));
    expect(fa.length).toBeGreaterThan(50);
    expect(both.length / fa.length).toBeLessThan(0.1); // independent: ~1% overlap, unsalted it would be 100%
  });
  it('reads filters from older phones (no salt) and rejects a bad hash count', () => {
    const keys = ['a@1', 'b@2'];
    const old = makeBloom(keys, 32768, 0);
    expect(old.s).toBeUndefined();
    expect(keys.every((k) => bloomHas(old, k))).toBe(true);
    expect(bloomHas({ ...old, k: 1e9 }, 'a@1')).toBe(false);
    expect(makeBloom(keys).s).toBeTypeOf('number');
  });
});

describe('request link', () => {
  it('round-trips through the link and rejects garbage', async () => {
    const req: Request = { t: 'p', v: 1, pk: 'abc', i: { state: 'Buenos Aires' }, b: makeBloom(['x@1']), nh: 1, g: 1 };
    const url = await requestLink(req, 'https://app.example/');
    const param = new URLSearchParams(url.split('?')[1]).get('pedido')!;
    const back = await readRequest(param);
    expect(back?.pk).toBe('abc');
    expect(back?.nh).toBe(1);
    expect(bloomHas(back!.b, 'x@1')).toBe(true);
    expect(await readRequest('nope')).toBeNull();
    expect(await readRequest(toB64url(await pack({ t: 'd', v: 1, c: [] })))).toBeNull();
  });
  it('fits cases in the file budget, newest first as given', () => {
    const cs = [base({ photo: new Uint8Array(1000) }), base({ photo: new Uint8Array(1000) }), base({ photo: new Uint8Array(1000) })];
    expect(fitFile(cs, false, 3000)).toHaveLength(2);
    expect(fitFile(cs, false)).toHaveLength(3);
  });
});

describe('codec and frames', () => {
  it('packs, splits into QR frames and rebuilds in any order', async () => {
    const msg = { t: 'd', v: 1, c: Array.from({ length: 40 }, () => toWire(base())) };
    const bytes = await pack(msg);
    const frames = toFrames(bytes, 200);
    expect(frames.length).toBeGreaterThan(1);
    const col = new Collector();
    let done: Uint8Array | undefined;
    // shuffled, with repeats, like a camera catching a loop
    const order = [...frames, ...frames].sort(() => Math.random() - 0.5);
    for (const f of order) done ??= col.add(f)?.done;
    expect(done).toBeDefined();
    const back = await unpack(done!);
    expect(back.c.length).toBe(40);
    expect(back.c[0][0][1]).toBe(msg.c[0][0][1]);
  });
  it('encodes a decoded tuple to the same bytes (signatures stay valid)', async () => {
    const c = base({ photo: new Uint8Array([1, 2, 3]), lat: -34.123, lng: -58.987 });
    c.pd = await photoDigest(c.photo!);
    const a = cborEncode(tuple(c)) as Uint8Array<ArrayBuffer>;
    const b = cborEncode(cborDecode(a));
    expect(Buffer.from(b).equals(Buffer.from(a))).toBe(true);
  });
});

describe('signed cases', () => {
  let pub: CryptoKey, priv: CryptoKey;
  beforeAll(async () => {
    const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    pub = pair.publicKey;
    priv = pair.privateKey;
  });
  it('keeps HD photos whose signed digest matches and drops swapped ones', async () => {
    const pk = toB64url(new Uint8Array(await crypto.subtle.exportKey('raw', pub)));
    const photo = crypto.getRandomValues(new Uint8Array(5000));
    const hd = randomBytes(150000);
    const c = base({ au: pk, photo, hd, pd: await photoDigest(photo), hdd: await photoDigest(hd) });
    c.sig = new Uint8Array(await crypto.subtle.sign('Ed25519', priv, cborEncode(tuple(c)) as Uint8Array<ArrayBuffer>));
    const roundTrip = async (w: unknown) => fromWire(cborDecode(cborEncode(w)));

    const full = await roundTrip(toWire(c, { photo: true, hd: true }));
    expect(full?.hd?.length).toBe(150000);
    expect(full?.photo?.length).toBe(5000);

    const noHd = await roundTrip(toWire(c, { photo: true, hd: false }));
    expect(noHd).not.toBeNull();
    expect(noHd!.hd).toBeNull(); // QR mode: case still valid without the HD photo

    const swapped = toWire(c, { photo: true, hd: true });
    swapped[4] = crypto.getRandomValues(new Uint8Array(1000));
    const s = await roundTrip(swapped);
    expect(s).not.toBeNull();
    expect(s!.hd).toBeNull(); // wrong bytes: photo dropped, case kept

    const tampered = toWire(c);
    (tampered[0] as unknown[])[3] = 'R';
    expect(await roundTrip(tampered)).toBeNull();
  });

  it('carries a separately signed gallery record and drops a forged one without losing the case', async () => {
    const pk = toB64url(new Uint8Array(await crypto.subtle.exportKey('raw', pub)));
    const signWith = async (x: unknown[]) => new Uint8Array(await crypto.subtle.sign('Ed25519', priv, cborEncode(x) as Uint8Array<ArrayBuffer>));
    const gal = [
      { d: await photoDigest(new Uint8Array([1])), hd: await photoDigest(new Uint8Array([2])), ph: '0123456789abcdef' },
      { d: await photoDigest(new Uint8Array([3])), hd: null, ph: 'fedcba9876543210' },
    ];
    const c = base({ au: pk, gal });
    c.sig = await signWith(tuple(c));
    c.gsig = await signWith(galleryTuple(c));
    const roundTrip = async (w: unknown) => fromWire(cborDecode(cborEncode(w)));

    const w = toWire(c);
    expect(w.length).toBe(6);
    const ok = await roundTrip(w);
    expect(ok?.gal).toEqual(gal);

    // An older phone reads only the first five elements: the case itself must still verify.
    expect((await roundTrip(w.slice(0, 5)))?.gal).toBeNull();

    // Gallery signed for another version (replay) or with a swapped digest: gallery dropped, case kept.
    const stale = toWire(c) as unknown[];
    stale[5] = [galleryTuple({ ...c, v: 0 }), await signWith(galleryTuple({ ...c, v: 0 }))];
    const s1 = await roundTrip(stale);
    expect(s1).not.toBeNull();
    expect(s1!.gal).toBeNull();
    const forged = toWire(c) as unknown[];
    const ft = galleryTuple({ ...c, gal: [{ ...gal[0], d: await photoDigest(new Uint8Array([9])) }] });
    forged[5] = [ft, c.gsig];
    const s2 = await roundTrip(forged);
    expect(s2).not.toBeNull();
    expect(s2!.gal).toBeNull();
  });

  it('carries a separately signed traits record that older phones can skip', async () => {
    const pk = toB64url(new Uint8Array(await crypto.subtle.exportKey('raw', pub)));
    const signWith = async (x: unknown[]) => new Uint8Array(await crypto.subtle.sign('Ed25519', priv, cborEncode(x) as Uint8Array<ArrayBuffer>));
    const traits = { dob: '2021-06-01', neu: 'Y' as const, eyes: '#5A3C28', eyes2: null, tail: 1 as const, collar: 'Y' as const, collarHex: null, idtag: 'N' as const };
    const c = base({ au: pk, ...traits });
    c.sig = await signWith(tuple(c));
    c.xsig = await signWith(traitsTuple(c));
    const roundTrip = async (w: unknown) => fromWire(cborDecode(cborEncode(w)));

    const w = toWire(c);
    expect(w.length).toBe(8);
    expect(w[5]).toBeNull();
    expect(w[6]).toBeNull();
    expect(await roundTrip(w)).toMatchObject(traits);
    // An older phone reads the first five to seven elements: the case still verifies, without traits.
    expect((await roundTrip(w.slice(0, 7)))?.neu).toBeNull();

    // Forged (a "no" turned into "yes") or replayed for another version: traits dropped, case kept.
    const forged = toWire(c) as unknown[];
    forged[7] = [traitsTuple({ ...c, idtag: 'Y' }), c.xsig];
    expect(await roundTrip(forged)).toMatchObject({ id: c.id, idtag: null });
    const stale = toWire(c) as unknown[];
    stale[7] = [traitsTuple({ ...c, v: 0 }), await signWith(traitsTuple({ ...c, v: 0 }))];
    expect(await roundTrip(stale)).toMatchObject({ id: c.id, neu: null });

    // The collar colour never travels with a lost or found case, even signed; a value off the palette is refused.
    expect((traitsTuple({ ...c, collarHex: '#FF0000' })[5] as unknown[])[6]).toBeNull();
    const seen = base({ au: pk, kind: 'S', collar: 'Y', collarHex: '#FF0000' });
    seen.sig = await signWith(tuple(seen));
    seen.xsig = await signWith(traitsTuple(seen));
    expect((await roundTrip(toWire(seen)))?.collarHex).toBe('#FF0000');
    const odd = base({ au: pk, kind: 'S', eyes: '#123456' });
    odd.sig = await signWith(tuple(odd));
    odd.xsig = await signWith(traitsTuple(odd));
    expect((await roundTrip(toWire(odd)))?.eyes).toBeNull();
  });

  it('carries a separately signed foster record on found cases that older phones can skip', async () => {
    const pk = toB64url(new Uint8Array(await crypto.subtle.exportKey('raw', pub)));
    const signWith = async (x: unknown[]) => new Uint8Array(await crypto.subtle.sign('Ed25519', priv, cborEncode(x) as Uint8Array<ArrayBuffer>));
    const roundTrip = async (w: unknown) => fromWire(cborDecode(cborEncode(w)));
    const c = base({ au: pk, kind: 'F', keep: '2026-12-20', adopt: 1 });
    c.sig = await signWith(tuple(c));
    c.osig = await signWith(fosterTuple(c));

    const w = toWire(c);
    expect(w.length).toBe(10);
    expect(w.slice(5, 9)).toEqual([null, null, null, null]); // records before it left empty
    expect(await roundTrip(w)).toMatchObject({ keep: '2026-12-20', adopt: 1 });
    expect(await roundTrip(w.slice(0, 9))).toMatchObject({ keep: null, adopt: null }); // an older phone

    // Forged, replayed for another version, or riding on a lost case: foster dropped, case kept.
    const forged = toWire(c) as unknown[];
    forged[9] = [fosterTuple({ ...c, keep: '2027-06-01' }), c.osig];
    expect(await roundTrip(forged)).toMatchObject({ id: c.id, keep: null });
    const stale = toWire(c) as unknown[];
    stale[9] = [fosterTuple({ ...c, v: 0 }), await signWith(fosterTuple({ ...c, v: 0 }))];
    expect(await roundTrip(stale)).toMatchObject({ id: c.id, adopt: null });
    const lost = base({ au: pk, kind: 'L' });
    lost.sig = await signWith(tuple(lost));
    const t = ['o', 1, lost.id, lost.v, lost.au, ['2026-12-20', null]];
    expect(await roundTrip([...toWire(lost), null, null, null, null, [t, await signWith(t)]])).toMatchObject({ id: lost.id, keep: null });
    // A lost case never signs nor sends one.
    expect(fosterTuple({ ...lost, keep: '2026-12-20', adopt: 1 })[5]).toEqual([null, null]);
  });

  it('carries a separately signed links record that older phones can skip', async () => {
    const pk = toB64url(new Uint8Array(await crypto.subtle.exportKey('raw', pub)));
    const signWith = async (x: unknown[]) => new Uint8Array(await crypto.subtle.sign('Ed25519', priv, cborEncode(x) as Uint8Array<ArrayBuffer>));
    const roundTrip = async (w: unknown) => fromWire(cborDecode(cborEncode(w)));
    const links = ['https://facebook.com/groups/123/posts/456', 'https://instagram.com/p/Cabc123'];
    const c = base({ au: pk, kind: 'S', links });
    c.sig = await signWith(tuple(c));
    c.lsig = await signWith(linksTuple(c));

    const w = toWire(c);
    expect(w.length).toBe(11);
    expect(w.slice(5, 10)).toEqual([null, null, null, null, null]); // records before it left empty
    expect(await roundTrip(w)).toMatchObject({ links });
    expect(await roundTrip(w.slice(0, 10))).toMatchObject({ id: c.id, links: null }); // an older phone

    // Forged, replayed for another version, unclean, too many or repeated: links dropped, case kept.
    const forged = toWire(c) as unknown[];
    forged[10] = [linksTuple({ ...c, links: ['https://evil.example/login'] }), c.lsig];
    expect(await roundTrip(forged)).toMatchObject({ id: c.id, links: null });
    const stale = toWire(c) as unknown[];
    stale[10] = [linksTuple({ ...c, v: 0 }), await signWith(linksTuple({ ...c, v: 0 }))];
    expect(await roundTrip(stale)).toMatchObject({ id: c.id, links: null });
    for (const bad of [
      ['https://www.instagram.com/p/Cabc123/?igsh=xyz'], // not in clean form
      ['http://instagram.com/p/C1'],
      Array.from({ length: 6 }, (_, i) => `https://instagram.com/p/C${i}`),
      [links[0], links[0]],
      [],
    ]) {
      const t = linksTuple({ ...c, links: bad });
      const x = toWire(c) as unknown[];
      x[10] = [t, await signWith(t)];
      expect(await roundTrip(x)).toMatchObject({ id: c.id, links: null });
    }
  });

  it('carries a separately signed breed record that older phones can skip', async () => {
    const pk = toB64url(new Uint8Array(await crypto.subtle.exportKey('raw', pub)));
    const signWith = async (x: unknown[]) => new Uint8Array(await crypto.subtle.sign('Ed25519', priv, cborEncode(x) as Uint8Array<ArrayBuffer>));
    const roundTrip = async (w: unknown) => fromWire(cborDecode(cborEncode(w)));
    const c = base({ au: pk, breed: 'Caniche', bid: 172 });
    c.sig = await signWith(tuple(c));
    c.rsig = await signWith(breedTuple(c));

    const w = toWire(c);
    expect(w.length).toBe(9);
    expect(w[7]).toBeNull(); // no traits: slot left empty, so phones that read eight elements skip it
    expect(await roundTrip(w)).toMatchObject({ bid: 172 });
    expect((await roundTrip(w.slice(0, 8)))?.bid).toBeNull();

    // Forged, replayed for another version, or a cat code on a dog: breed dropped, case kept.
    const forged = toWire(c) as unknown[];
    forged[8] = [breedTuple({ ...c, bid: 122 }), c.rsig];
    expect(await roundTrip(forged)).toMatchObject({ id: c.id, bid: null });
    const stale = toWire(c) as unknown[];
    stale[8] = [breedTuple({ ...c, v: 0 }), await signWith(breedTuple({ ...c, v: 0 }))];
    expect(await roundTrip(stale)).toMatchObject({ id: c.id, bid: null });
    const cat = toWire(c) as unknown[];
    cat[8] = [breedTuple({ ...c, bid: 20001 }), await signWith(breedTuple({ ...c, bid: 20001 }))];
    expect(await roundTrip(cat)).toMatchObject({ id: c.id, bid: null });
  });

  it('detects tampering', async () => {
    const pk = toB64url(new Uint8Array(await crypto.subtle.exportKey('raw', pub)));
    const c = base({ au: pk });
    const sig = new Uint8Array(await crypto.subtle.sign('Ed25519', priv, cborEncode(tuple(c)) as Uint8Array<ArrayBuffer>));
    const ok = await crypto.subtle.verify('Ed25519', pub, sig, cborEncode(tuple(c)) as Uint8Array<ArrayBuffer>);
    const bad = await crypto.subtle.verify('Ed25519', pub, sig, cborEncode(tuple({ ...c, st: 'R' })) as Uint8Array<ArrayBuffer>);
    expect(ok).toBe(true);
    expect(bad).toBe(false);
  });
});

describe('peer filter', () => {
  it('knows when the peer already has a version with the photos we would send', () => {
    const c = base({ id: 'X', au: 'k' });
    const peer = new Set([haveKey({ ...c, photo: 1, hd: null })]); // peer has thumbnail only
    const has = (k: string) => peer.has(k);
    expect(peerHas(has, c, false, false)).toBe(true);
    expect(peerHas(has, c, true, false)).toBe(true);
    expect(peerHas(has, c, true, true)).toBe(false); // we can add the HD photo
    expect(peerHas(has, { ...c, v: 2 }, false, false)).toBe(false); // newer version
  });
});

describe('photo round', () => {
  it('peer filter: gallery record counts only when asked', () => {
    const c = base({ id: 'Y', au: 'k' });
    const peer = new Set([haveKey({ ...c, photo: 1, hd: null })]);
    const has = (k: string) => peer.has(k);
    expect(peerHas(has, c, true, false, false)).toBe(true); // older peer: gallery ignored
    expect(peerHas(has, c, true, false, true)).toBe(false); // peer lacks the gallery record
    peer.add(haveKey({ ...c, photo: 1, hd: null, gal: [1] }));
    expect(peerHas(has, c, true, false, true)).toBe(true);
  });

  it('keeps only bytes that match a digest it asked for, once each', async () => {
    const a = crypto.getRandomValues(new Uint8Array(3000));
    const b = crypto.getRandomValues(new Uint8Array(3000));
    const asked = [await photoDigest(a)];
    const got = await checkBlobs([b, a, a, 'x', randomBytes(300000)], asked);
    expect(got.length).toBe(1);
    expect(got[0]).toEqual(a);
  });

  it('inbox keeps rounds apart and buffers messages that arrive between them', async () => {
    // Two fake channel ends wired to each other.
    class End extends EventTarget {
      other!: End;
      bufferedAmount = 0;
      bufferedAmountLowThreshold = 0;
      send(b: Uint8Array) {
        const data = b.slice().buffer;
        queueMicrotask(() => this.other.dispatchEvent(Object.assign(new Event('message'), { data })));
      }
    }
    const x = new End(), y = new End();
    x.other = y;
    y.other = x;
    const inbox = new Inbox(y as unknown as RTCDataChannel);
    const big = randomBytes(200000); // split into 64 KB chunks
    await sendAll(x as unknown as RTCDataChannel, [await pack({ r: 1 }), big]);
    await sendAll(x as unknown as RTCDataChannel, [await pack({ r: 2 })]); // sent before anyone asks
    await new Promise((r) => setTimeout(r, 0));
    const one = await inbox.next();
    expect(one.length).toBe(2);
    expect(await unpack(one[0])).toEqual({ r: 1 });
    expect(one[1]).toEqual(big);
    expect(await unpack((await inbox.next())[0])).toEqual({ r: 2 });
    await expect(inbox.next(30)).rejects.toThrow('timeout');
  });
});

describe('case file', () => {
  it('finds the packed data inside the shared .html page, and takes bare bytes as they are', async () => {
    const inner = await pack({ app: 'mm-mobile', t: 'cases', v: 1, c: [toWire(base())], b: [] });
    let b64 = '';
    for (const x of inner) b64 += String.fromCharCode(x);
    const html = `<!DOCTYPE html><html><body><h2>Toby &lt;3</h2>\n<script type="application/x-mmcase" id="mmcase">${btoa(b64)}</script></body></html>`;
    const got = extractBundle(new TextEncoder().encode(html));
    expect(got).toEqual(inner);
    expect((await unpack(got!)).c.length).toBe(1);
    expect(extractBundle(inner)).toBe(inner);
    expect(extractBundle(new TextEncoder().encode('<html><body>otra cosa</body></html>'))).toBeNull();
  });
});

describe('compact SDP', () => {
  const sdp = [
    'v=0', 'o=- 4611 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0',
    'm=application 50000 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
    'a=candidate:1 1 udp 2113937151 3f6e1b2c-1111-2222-3333-444455556666.local 50000 typ host generation 0',
    'a=candidate:2 1 udp 1677729535 181.1.2.3 50000 typ srflx raddr 0.0.0.0 rport 0 generation 0',
    'a=candidate:3 1 tcp 1518280447 192.168.0.5 9 typ host tcptype active',
    'a=ice-ufrag:abcd', 'a=ice-pwd:0123456789abcdefghijklmn',
    'a=fingerprint:sha-256 ' + Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0').toUpperCase()).join(':'),
    'a=setup:actpass', 'a=mid:0', 'a=sctp-port:5000',
  ].join('\r\n');
  it('keeps what a data channel needs and fits one QR', async () => {
    const c = compactSdp(sdp);
    expect(c.u).toBe('abcd');
    expect(c.f.length).toBe(32);
    expect(c.c).toEqual([
      ['3f6e1b2c-1111-2222-3333-444455556666.local', 50000, 'h'],
      ['181.1.2.3', 50000, 's'],
    ]);
    expect((await pack(c)).length).toBeLessThan(220);
    const back = compactSdp(expandSdp(c, 'answer'));
    expect(back).toEqual(c);
  });
});

describe('matching', () => {
  it('scores a likely match high and rules out impossible ones', () => {
    const lost = base();
    const found = base({ kind: 'F', date: '2026-12-03', lat: -34.71, lng: -58.4, mine: 0, name: null });
    const now = Date.parse('2026-12-05T12:00:00-03:00');
    const r = score(lost, found, now)!;
    expect(r.score).toBeGreaterThan(80);
    expect(score(lost, { ...found, sp: 'C' }, now)).toBeNull();
    expect(score(lost, { ...found, kind: 'L' }, now)).toBeNull();
    expect(score(lost, { ...found, date: '2026-11-30' }, now)).toBeNull(); // found before it was lost
    expect(score(lost, { ...found, lat: -31.4, lng: -64.18 }, now)).toBeNull(); // Córdoba
    expect(score(lost, { ...found, sex: 'F' }, now)).toBeNull(); // male against female
    const unlike = score(lost, { ...found, colors: ['#A52A2A'], size: 5, sex: 'U', coat: 3, pat: 'T' }, now)!;
    expect(unlike.score).toBeLessThan(r.score - 30);
  });

  it('does not compare a case without size or coat colour', () => {
    const now = Date.parse('2026-12-05T12:00:00-03:00');
    const bare = { size: null, colors: [], coat: null, pat: null };
    const lost = base(bare);
    const found = base({ ...bare, kind: 'F', date: '2026-12-03', lat: -34.71, lng: -58.4, mine: 0, name: null });
    // Without the rule, distance alone would make two near-empty cases a near-certain match.
    expect(score(lost, found, now)).toBeNull();
    expect(score(base(), { ...found, size: 3 }, now)).toBeNull(); // colour missing on one side
    expect(score(base(), { ...found, colors: ['#FFFFFF'] }, now)).toBeNull(); // size missing on one side
    expect(score(base(), { ...found, size: 3, colors: ['#FFFFFF'] }, now)).not.toBeNull();
    expect(candidates(lost, [found], 0, 30, undefined, now)).toEqual([]);
  });
});

describe('community votes', () => {
  let pk: string, priv: CryptoKey;
  beforeAll(async () => {
    const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    pk = toB64url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
    priv = pair.privateKey;
  });
  const signed = async (o: { a: string; b: string; val: unknown; t: number; au?: string }) => {
    const t = voteTuple({ ...o, au: o.au ?? pk } as Vote);
    return [t, new Uint8Array(await crypto.subtle.sign('Ed25519', priv, cborEncode(t) as Uint8Array<ArrayBuffer>))];
  };

  it('keys a pair the same way from either side', () => {
    expect(pairKey('B', 'A')).toEqual(pairKey('A', 'B'));
    expect(pairKey('B', 'A')).toEqual(['A|B', 'A', 'B']);
  });

  it('accepts a signed vote and refuses tampered, reordered, stale or future ones', async () => {
    const now = Date.now();
    const [a, b] = pairKey(ulid(), 'mm:123').slice(1);
    const w = await signed({ a, b, val: 1, t: now });
    const v = await fromVoteWire(cborDecode(cborEncode(w)), now);
    expect(v).toMatchObject({ p: `${a}|${b}`, val: 1, au: pk, mine: 0 });

    const flipped = [[...(w[0] as unknown[])], w[1]];
    (flipped[0] as unknown[])[4] = -1; // someone turns a yes into a no
    expect(await fromVoteWire(flipped, now)).toBeNull();
    expect(await fromVoteWire(await signed({ a: b, b: a, val: 1, t: now }), now)).toBeNull(); // ids out of order
    expect(await fromVoteWire(await signed({ a, b, val: 2, t: now }), now)).toBeNull();
    expect(await fromVoteWire(await signed({ a, b: 'not-a-case', val: 1, t: now }), now)).toBeNull();
    expect(await fromVoteWire(await signed({ a, b, val: 1, t: now - 200 * 86400000 }), now)).toBeNull();
    expect(await fromVoteWire(await signed({ a, b, val: 1, t: now + 3 * 86400000 }), now)).toBeNull();
    expect(await fromVoteWire(await signed({ a, b, val: 0, t: now }), now)).not.toBeNull(); // taking it back is valid
  });

  it('counts one vote per phone, ignores taken-back ones, and knows mine', () => {
    const v = (au: string, val: 1 | -1 | 0, p = 'A|B') => ({ p, a: 'A', b: 'B', val, t: 1, au, sig: new Uint8Array(64), mine: 0, rx: 0 }) as Vote;
    const t = tally([v('x', 1), v('y', 1), v('z', -1), v('me', 0), v('x', 1, 'A|C')], 'me');
    expect(t.get('A|B')).toEqual({ up: 2, down: 1, me: 0 });
    expect(t.get('A|C')).toEqual({ up: 1, down: 0, me: 0 });
    expect(voteKey(v('x', 1))).toBe('A|B|x@1');
  });

  it('lets votes lift a borderline candidate into view, capped, without bypassing hard rules', () => {
    expect(voteBoost({ up: 10, down: 0 })).toBe(15);
    expect(voteBoost({ up: 0, down: 10 })).toBe(-15);
    expect(voteBoost(undefined)).toBe(0);

    const lost = base();
    // A weak candidate: right place and time, little else in common.
    const now = Date.parse('2026-12-21T12:00:00-03:00');
    const weak = base({ id: ulid(), kind: 'F', date: '2026-12-20', mine: 0, colors: ['#000000'], sex: 'U', coat: 3, pat: 'T', lat: -34.9, lng: -58.5 });
    const raw = score(lost, weak, now)!;
    expect(raw.score).toBeLessThan(SHOW_FROM);
    expect(raw.score).toBeGreaterThanOrEqual(SHOW_FROM - 15);
    expect(candidates(lost, [weak], undefined, undefined, undefined, now)).toHaveLength(0);
    const p = pairKey(lost.id, weak.id)[0];
    const voted = candidates(lost, [weak], undefined, undefined, new Map([[p, { up: 10, down: 0, me: 0 as const }]]), now);
    expect(voted).toHaveLength(1);
    expect(voted[0]).toMatchObject({ score: raw.score, up: 10 }); // the shown score stays the engine's own

    const cat = { ...weak, sp: 'C' as const };
    expect(candidates(lost, [cat], undefined, undefined, new Map([[pairKey(lost.id, cat.id)[0], { up: 50, down: 0, me: 0 as const }]]), now)).toHaveLength(0);
  });
});

describe('misionmascota.org mapping', () => {
  it('maps a public post to MEIDAM codes', () => {
    const c = fromMM({
      id: 2450, type: 'found', status: 'active', species: 'dog', pet_name: '',
      characteristics: { breed: null, size: 4, gender: 'macho', colors: 'Blanco, Plata', coat_length: 2, description: '' },
      location: { city: 'Temperley', province: 'Buenos Aires', lat: -34.76, lng: -58.38 },
      dates: { event_at: '2026-12-06', posted_at: '2026-12-06' },
      story: 'Soy (macho) me encontraron...',
      photo: { thumbnail: 'https://misionmascota.org/storage/x-thumb.jpg', full: null },
      url: 'https://misionmascota.org/mascota/ficha/2450',
    })!;
    expect(c).toMatchObject({
      id: 'mm:2450', kind: 'F', sp: 'D', sex: 'M', size: 4, coat: 2, colors: ['#FFFFFF', '#C0C0C0'],
      state: 'Buenos Aires', au: 'misionmascota.org', name: null,
    });
  });

  it('keeps all three coat colours, with names as the site writes them', async () => {
    const { colorNamesToHex } = await import('../src/lib/vocab');
    expect(colorNamesToHex('Negro, Arena / Beige, Marrón Dorado')).toEqual(['#000000', '#E5AA70', '#FFD700']);
    expect(colorNamesToHex('Arena / Beige, Crema, Blanco')).toEqual(['#E5AA70', '#FFFDD0', '#FFFFFF']);
    expect(colorNamesToHex('Gris, Marrón Chocolate, Azul Grisáceo')).toEqual(['#808080', '#654321', '#8099B2']);
  });
});

describe('map blur', () => {
  it('snaps to the ~1 km cell centre, and a seed picks a fixed spot inside the cell', async () => {
    const { blur, km, BLUR_M } = await import('../src/lib/geo');
    const c = blur(-34.7054, -58.3913);
    expect(c).toEqual({ lat: -34.71, lng: -58.39 });
    expect(km(-34.7054, -58.3913, c.lat, c.lng) * 1000).toBeLessThan(BLUR_M);
    const a = blur(-34.7054, -58.3913, 'case-1');
    expect(blur(-34.7054, -58.3913, 'case-1')).toEqual(a);
    expect(blur(-34.7054, -58.3913, 'case-2')).not.toEqual(a);
    expect(Math.abs(a.lat - c.lat)).toBeLessThanOrEqual(0.005);
    expect(Math.abs(a.lng - c.lng)).toBeLessThanOrEqual(0.005);
    // Moving the true point inside its cell does not move the dot.
    expect(blur(-34.7072, -58.3881, 'case-1')).toEqual(a);
  });
});

describe('reputation', () => {
  it('ranks author keys by days active, cases passed along and posts by kind', async () => {
    const { ranking, pointsOf } = await import('../src/lib/reputation');
    const { ulidTime } = await import('../src/lib/ulid');
    const DAY = 86_400_000;
    const t0 = Date.UTC(2026, 10, 1);
    expect(ulidTime(ulid(t0))).toBe(t0);
    expect(ulidTime('mm:2450')).toBeNull();
    const sig = new Uint8Array(64);
    const cases = [
      // a: active 10 days, one lost passed along by someone else (hops 2), one found straight from them (hops 1)
      base({ id: ulid(t0), au: 'a', kind: 'L', t: t0 + DAY, hops: 2, src: 'peer', mine: 0, sig }),
      base({ id: ulid(t0 + 2 * DAY), au: 'a', kind: 'F', t: t0 + 9 * DAY + 5, hops: 1, src: 'peer', mine: 0, sig }),
      // b: one seen, one day
      base({ id: ulid(t0), au: 'b', kind: 'S', t: t0 + 1000, hops: 3, src: 'peer', mine: 0, sig }),
      // imported site posts and unsigned drafts carry no reputation
      base({ id: 'mm:1', au: 'misionmascota.org', kind: 'F', t: t0, sig: null }),
    ];
    const r = ranking(cases);
    expect(r.map((x) => x.au)).toEqual(['a', 'b']);
    expect(r[0]).toMatchObject({ days: 10, shared: 1, L: 1, F: 1, S: 0, points: 1 + 2 + 3 + 5 });
    expect(r[1]).toMatchObject({ days: 1, shared: 1, S: 1, points: 0 + 2 + 2 });
    expect(pointsOf({ days: 5000, shared: 0, L: 0, F: 0, S: 0 })).toBe(52);
  });
});

describe('sealed boxes', () => {
  for (const noble of [false, true]) {
    it(`opens only with the right key and refuses changed bytes (${noble ? 'noble' : 'WebCrypto'})`, async () => {
      useNoble(noble);
      const me = await newBoxKey(), other = await newBoxKey();
      const msg = new TextEncoder().encode('hola, creo que lo tengo');
      const box = await seal(me.pub, msg);
      expect(box.length).toBe(msg.length + BOX_OVERHEAD);
      expect(new TextDecoder().decode((await unseal(me, box))!)).toBe('hola, creo que lo tengo');
      expect(await unseal(other, box)).toBeNull();
      const bad = box.slice();
      bad[50] ^= 1;
      expect(await unseal(me, bad)).toBeNull();
      expect(await unseal(me, box.slice(0, 20))).toBeNull();
    });
  }
  it('both curve implementations agree', async () => {
    useNoble(false);
    const k = await newBoxKey();
    useNoble(true);
    const box = await seal(k.pub, new Uint8Array([1, 2, 3]));
    useNoble(false);
    expect(await unseal(k, box)).toEqual(new Uint8Array([1, 2, 3]));
  });
});

describe('contact channels', () => {
  it('normalizes what people type', () => {
    expect(normalize('ig', 'https://www.instagram.com/ejemplo.mascota.test/')).toEqual({ value: '@ejemplo.mascota.test' });
    expect(normalize('ig', 'luna')).toEqual({ value: '@luna' });
    expect('error' in normalize('ig', 'no vale!')).toBe(true);
    expect(normalize('mail', ' Luna@Correo.com ')).toEqual({ value: 'luna@correo.com' });
    expect('error' in normalize('tel', '12')).toBe(true);
    expect('error' in normalize('other', 'a · b')).toBe(true);
  });
  it('round-trips through the contact slot and reads old free text as other', () => {
    const list = [
      { type: 'ig' as const, value: '@luna' },
      { type: 'mmn' as const, value: 'luna22' },
      { type: 'mail' as const, value: 'luna@x.com' },
      { type: 'other' as const, value: 'Preguntar en la veterinaria' },
    ];
    const s = serialize(list)!;
    expect(s).toBe('IG @luna · MMN luna22 · Email luna@x.com · Preguntar en la veterinaria');
    expect(parse(s)).toEqual(list);
    expect(parse('WhatsApp 11 5555 5555')).toEqual([{ type: 'other', value: 'WhatsApp 11 5555 5555' }]);
    expect(href({ type: 'tel', value: '+54 9 11 5555-5555' })).toBe('https://wa.me/5491155555555');
  });
});

describe('knocks', () => {
  let pk: string, priv: CryptoKey, ownerPk: string, ownerPriv: CryptoKey;
  beforeAll(async () => {
    useNoble(false);
    const gen = async () => {
      const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
      return [toB64url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))), pair.privateKey] as const;
    };
    [pk, priv] = await gen();
    [ownerPk, ownerPriv] = await gen();
  });
  const signWith = async (k: CryptoKey, t: unknown[]) => new Uint8Array(await crypto.subtle.sign('Ed25519', k, cborEncode(t) as Uint8Array<ArrayBuffer>));

  it('accepts a signed knock that only the owner opens, and refuses tampered, stale or self-addressed ones', async () => {
    const owner = await newBoxKey();
    const now = Date.now();
    const c = ulid();
    const box = await seal(owner.pub, cborEncode({ c: 'IG @finder', n: 'Lo tengo yo', k: new Uint8Array(32).fill(7) }));
    const t = knockTuple({ c, re: null, t: now, au: pk, box });
    const k = await fromKnockWire(cborDecode(cborEncode([t, await signWith(priv, t)])), now);
    expect(k?.c).toBe(c);
    expect(readBody(await unseal(owner, k!.box))).toEqual({ c: 'IG @finder', n: 'Lo tengo yo', k: new Uint8Array(32).fill(7) });

    const changed = [...t];
    changed[2] = ulid();
    expect(await fromKnockWire([changed, await signWith(priv, t)], now)).toBeNull();
    const stale = knockTuple({ c, re: null, t: now - KNOCK_TTL - 1, au: pk, box });
    expect(await fromKnockWire([stale, await signWith(priv, stale)], now)).toBeNull();
    const self = knockTuple({ c, re: pk, t: now, au: pk, box });
    expect(await fromKnockWire([self, await signWith(priv, self)], now)).toBeNull();
    const big = knockTuple({ c, re: null, t: now, au: pk, box: new Uint8Array(MAX_BOX + 1) });
    expect(await fromKnockWire([big, await signWith(priv, big)], now)).toBeNull();
    const mmCase = knockTuple({ c: 'mm:123', re: null, t: now, au: pk, box });
    expect(await fromKnockWire([mmCase, await signWith(priv, mmCase)], now)).toBeNull();
  });

  it('carries the owner box record with the case and drops a forged one', async () => {
    const owner = await newBoxKey();
    const c = base({ au: ownerPk, bx: owner.pub, bsig: await signWith(ownerPriv, boxTuple(ownerPk, owner.pub)) });
    c.sig = await signWith(ownerPriv, tuple(c));
    const back = await fromWire(cborDecode(cborEncode(toWire(c))));
    expect(back?.bx).toEqual(owner.pub);
    // The gallery place stays null so older phones still read the case.
    expect((toWire(c) as unknown[])[5]).toBeNull();
    // Someone else's signature over the record: case still good, no box key.
    const forged = toWire({ ...c, bsig: await signWith(priv, boxTuple(ownerPk, owner.pub)) });
    const f = await fromWire(cborDecode(cborEncode(forged)));
    expect(f).not.toBeNull();
    expect(f!.bx).toBeNull();
  });

  it('reads only bodies this app writes', () => {
    expect(readBody(cborEncode({ c: 'x', n: 'y', m: 'nope' }))).toEqual({ c: 'x', n: 'y' });
    expect(readBody(cborEncode({ c: 'x'.repeat(201), n: '' }))).toBeNull();
    expect(readBody(new Uint8Array([0xff]))).toBeNull();
  });
});
