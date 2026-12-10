import { allCases, changed, db, getBlob, putBlobs } from './db';
import { bloomHas, makeBloom, type BloomData } from './bloom';
import { km, DAY } from './geo';
import { pack, unpack } from './codec';
import { digest16, fromB64url, own, toB64url, toHex } from './bytes';
import { MAX_HD, MAX_PHOTO } from './image';
import { identity } from './identity';
import { fromWire, haveKey, peerHas, sameBytes, MAX_HOPS, MAX_OPEN_PER_AUTHOR, MM_AUTHOR, toWire, traitsOf, type Wire } from './wire';
import type { CompactSdp } from './rtc';
import type { Interest, PetCase } from './types';
import { toVoteWire, voteBloom, voteDelta, type Vote, type VoteWire } from './votes';
import { blockedKeys, knockBloom, knockDelta, toKnockWire, type Knock, type KnockWire } from './knocks';
import { droppedKeys, loadDropped } from './provenance';
import { isRemoved, tombBloom, tombIndex, type Tomb } from './moderation';
import { bundlesFor, type Bundle, type ReceiptWire } from './receipts';
import { reunionBloom, reunionDelta, type ReunionWire } from './reunions';
import { attsFor, type Att } from './attest';
import { carryBloom, carryDelta, makeOffer, type CarryOffer, type CarryWire } from './carries';
import type { Via } from './types';

/** First QR (A → B) and reply QR (B → A). */
export interface Hello {
  t: 'h' | 'r';
  v: 1;
  pk: string;
  i: Interest | null;
  b: BloomData;
  r: CompactSdp | null;
  nh?: 1; // "do not send me HD photos" (saves space on this phone)
  g?: 1; // understands gallery records and the photo round on a direct connection
  vb?: BloomData; // votes this phone holds; missing means it does not understand votes
  kb?: BloomData; // knocks this phone holds; missing means it does not understand knocks
  n?: Uint8Array; // random nonce the other side signs to prove its key (provenance.ts); missing on older phones
  ps?: Uint8Array; // reply only: B's proof over A's nonce
  xb?: BloomData; // moderation tombstones this phone holds (moderation.ts); missing on older phones
  rb?: BloomData; // co-signed reunion records this phone holds (reunions.ts); missing on older phones
  cb?: BloomData; // carry receipts this phone holds (carries.ts); missing on older phones
}
/** Cases (any direction, also a single shared case). */
export interface Data {
  t: 'd';
  v: 1;
  c: Wire[];
  vt?: VoteWire[]; // community votes on pairs; older phones ignore them
  kn?: KnockWire[]; // knocks to case owners and their replies; older phones ignore them
  f?: string[]; // case ids the sender asks the receiver to follow (follow.ts); older phones ignore it
  ps?: Uint8Array; // from A in a live sync: A's proof over B's nonce (provenance.ts)
  xt?: Tomb[]; // moderation tombstones (moderation.ts); each checks itself; older phones ignore them
  mr?: ReceiptWire; // my meeting receipt for the peer, once its key proved itself (receipts.ts)
  tb?: Bundle[]; // authors' receipt bundles beside their cases; direct link and files only (receipts.ts)
  ru?: ReunionWire[]; // co-signed reunion records (reunions.ts); after the cases they name
  ta?: Att[]; // site attestations of the authors in this message, QR included (attest.ts)
  co?: CarryOffer; // live sync: my half of the carry receipts for the site-linked cases in this message (carries.ts)
  cr?: CarryWire[]; // complete carry receipts (carries.ts); after the cases they name
}
/** Direct connection, second round: photo digests this phone lacks. */
export interface Want {
  t: 'w';
  v: 1;
  d: Uint8Array[];
  mr?: ReceiptWire; // B's meeting receipt for A: B's case batches left before A's proof arrived (receipts.ts)
  cr?: CarryWire[]; // carry receipts I completed in this sync, so the giver learns at once (carries.ts)
}
/** Answer to a Want: the bytes the sender holds. Each is checked against the digest that was asked for. */
export interface Blobs {
  t: 'b';
  v: 1;
  b: Uint8Array[];
}
/**
 * Request ("pedido") for when the phones are apart: a Hello without WebRTC, sent as a link by WhatsApp or mail.
 * Whoever opens it answers with a case file holding only what the requester lacks.
 */
export interface Request {
  t: 'p';
  v: 1;
  pk: string;
  i: Interest | null;
  b: BloomData;
  nh?: 1;
  g?: 1;
  vb?: BloomData;
  kb?: BloomData;
  xb?: BloomData;
  rb?: BloomData;
  cb?: BloomData;
}
export type Msg = Hello | Data | Want | Blobs | Request;
export const MAX_WANT = 400;

export async function hello(
  t: 'h' | 'r',
  interest: Interest | null,
  rtc: CompactSdp | null,
  opts: { hd?: boolean; n?: Uint8Array; ps?: Uint8Array } = {},
): Promise<Hello> {
  const cases = await allCases();
  // Cases this phone undid go in the filter too, so peers stop offering them.
  const have = [...cases.map(haveKey), ...droppedKeys(await loadDropped())];
  const h: Hello = { t, v: 1, pk: (await identity()).pk, i: interest, b: makeBloom(have), r: rtc, g: 1, vb: await voteBloom(), kb: await knockBloom(), xb: await tombBloom(), rb: await reunionBloom(), cb: await carryBloom() };
  if (opts.hd === false) h.nh = 1;
  if (opts.n) h.n = opts.n;
  if (opts.ps) h.ps = opts.ps;
  return h;
}

export async function request(interest: Interest | null, opts: { hd?: boolean } = {}): Promise<Request> {
  const { t: _t, r: _r, n: _n, ps: _ps, ...rest } = await hello('h', interest, null, opts);
  return { t: 'p', ...rest };
}

export const REQUEST_PARAM = 'pedido';

/** The request as a link to this app: packed into the hash, so it never reaches a server. */
export async function requestLink(req: Request, appUrl = location.origin + location.pathname): Promise<string> {
  return `${appUrl}#/sync?${REQUEST_PARAM}=${toB64url(await pack(req))}`;
}

/** The request inside a link's parameter, or null if it is not a valid one. */
export async function readRequest(param: string): Promise<Request | null> {
  try {
    const m = await unpack(fromB64url(param));
    const b = m?.b;
    if (m?.t !== 'p' || m.v !== 1 || typeof m.pk !== 'string' || !b || !(b.b instanceof Uint8Array) || typeof b.m !== 'number') return null;
    const bloom = (x: { b?: unknown; m?: unknown } | undefined) => (x?.b instanceof Uint8Array && typeof x.m === 'number' ? { ...x, b: own(x.b) } as BloomData : undefined);
    return { ...m, b: { ...b, b: own(b.b) }, vb: bloom(m.vb), kb: bloom(m.kb), xb: bloom(m.xb), rb: bloom(m.rb), cb: bloom(m.cb) } as Request;
  } catch {
    return null;
  }
}

/** Keeps the newest-first cases that fit in a file of about maxBytes (gallery photos come on top). */
export function fitFile(cases: PetCase[], hd: boolean, maxBytes = 24 * 1024 * 1024): PetCase[] {
  let budget = maxBytes;
  return cases.filter((c) => (budget -= 400 + (c.photo?.length ?? 0) + (hd ? (c.hd?.length ?? 0) : 0)) > 0);
}

export function relevant(c: PetCase, i: Interest | null): boolean {
  if (!i) return true;
  if (i.lat != null && i.lng != null && c.lat != null && c.lng != null) return km(i.lat, i.lng, c.lat, c.lng) <= (i.r ?? 50);
  if (i.state && c.state) return i.state === c.state || (isBA(i.state) && isBA(c.state));
  return true;
}
const isBA = (s: string) => s === 'Buenos Aires' || s === 'Ciudad Autónoma de Buenos Aires';

/** What travels with each case: thumbnail (QR when enabled, always on direct links) and HD (direct links only). */
export interface Send {
  photos: boolean;
  hd: boolean;
}

/** Cases the peer lacks and cares about, including ones where it only lacks a photo we can send. Mine first, then newest. */
export async function delta(peer: Hello | { b: BloomData; i: Interest | null; nh?: 1; g?: 1 }, send: Send & { maxBytes?: number }): Promise<PetCase[]> {
  const now = Date.now();
  const has = (k: string) => bloomHas(peer.b, k);
  const hd = send.hd && !peer.nh;
  const idx = await tombIndex();
  const out = (await allCases())
    .filter((c) => c.exp > now && c.hops < MAX_HOPS)
    .filter((c) => !isRemoved(c, idx)) // removed by moderation: my own copy stays here but travels no more
    .filter((c) => c.st === 'A' || now - c.t < 30 * DAY) // closed cases travel a while, so copies get closed too
    .filter((c) => relevant(c, peer.i))
    .filter((c) => !peerHas(has, c, send.photos && !!c.photo, hd && !!c.hd, !!peer.g && !!c.gal?.length))
    .sort((a, b) => b.mine - a.mine || b.t - a.t);
  if (!send.maxBytes) return out;
  // Rough budget for slow QR mode: ~280 B per case plus the thumbnail.
  let budget = send.maxBytes;
  return out.filter((c) => (budget -= 280 + (send.photos && c.photo ? c.photo.length : 0)) > 0);
}

/** Votes the peer lacks on pairs in its area. Empty for phones that do not understand votes. */
export function votesFor(peer: { vb?: BloomData; i: Interest | null }, limit?: number): Promise<Vote[]> {
  return voteDelta(peer.vb, (c) => relevant(c, peer.i), limit);
}

/** Reunion records the peer lacks on cases in its area. Empty for phones that do not understand them. */
export function reunionsForPeer(peer: { rb?: BloomData; i: Interest | null }, limit?: number): Promise<ReunionWire[]> {
  return reunionDelta(peer.rb, (c) => relevant(c, peer.i), limit);
}

/** Carry receipts the peer lacks on cases in its area. Empty for phones that do not understand them. */
export function carriesForPeer(peer: { cb?: BloomData; i: Interest | null }, limit?: number): Promise<CarryWire[]> {
  return carryDelta(peer.cb, (c) => relevant(c, peer.i), limit);
}

/** Knocks the peer lacks on cases in its area. Empty for phones that do not understand knocks. */
export function knocksFor(peer: { kb?: BloomData; i: Interest | null }, limit?: number): Promise<Knock[]> {
  return knockDelta(peer.kb, (c) => relevant(c, peer.i), limit);
}

/** What else a data message may carry (provenance, moderation, receipts). */
export type Extra = { ps?: Uint8Array; tombs?: Tomb[]; mr?: ReceiptWire; tb?: Bundle[]; ru?: ReunionWire[]; ta?: Att[]; co?: CarryOffer | null; cr?: CarryWire[]; carryTo?: string };

export function dataMsg(cases: PetCase[], send: Send, votes: Vote[] = [], knocks: Knock[] = [], extra: Extra = {}): Data {
  const m: Data = { t: 'd', v: 1, c: cases.map((c) => toWire(c, { photo: send.photos, hd: send.hd })) };
  if (votes.length) m.vt = votes.map(toVoteWire);
  if (knocks.length) m.kn = knocks.map(toKnockWire);
  if (extra.ps) m.ps = extra.ps;
  if (extra.tombs?.length) m.xt = extra.tombs;
  if (extra.mr) m.mr = extra.mr;
  if (extra.tb?.length) m.tb = extra.tb;
  if (extra.ru?.length) m.ru = extra.ru;
  if (extra.ta?.length) m.ta = extra.ta;
  if (extra.co) m.co = extra.co;
  if (extra.cr?.length) m.cr = extra.cr;
  return m;
}

/**
 * Packs cases for the data channel, ~256 KB per message (the channel splits big messages itself). Each batch carries
 * the receipt bundles of its authors (direct link only, so always here) and, with `carryTo`, my half of the carry
 * receipts for its site-linked cases; the proof and my receipt ride in every batch.
 */
export async function packBatches(cases: PetCase[], send: Send, maxBytes = 256 * 1024, votes: Vote[] = [], knocks: Knock[] = [], extra: Extra = {}): Promise<Uint8Array[]> {
  const out: Uint8Array[] = [];
  const { ps, mr, tombs = [] } = extra;
  // Tombstones first, so the receiver refuses what they remove before the cases arrive.
  for (let i = 0; i < tombs.length; i += 500) out.push(await pack(dataMsg([], send, [], [], { ps, mr, tombs: tombs.slice(i, i + 500) })));
  let batch: PetCase[] = [];
  let size = 0;
  const flush = async () => {
    const authors = batch.map((c) => c.au);
    const co = extra.carryTo ? await makeOffer(batch, extra.carryTo) : null; // only to a peer that understands carries
    out.push(await pack(dataMsg(batch, send, [], [], { ps, mr, tb: await bundlesFor(authors), ta: await attsFor(authors), co })));
  };
  for (const c of cases) {
    const s = 300 + (send.photos ? (c.photo?.length ?? 0) : 0) + (send.hd ? (c.hd?.length ?? 0) : 0);
    if (batch.length && size + s > maxBytes) {
      await flush();
      batch = [];
      size = 0;
    }
    batch.push(c);
    size += s;
  }
  // Even with no cases to send, the proof goes in a first message, so the peer knows who this is.
  if (batch.length || ps || mr) await flush();
  // Votes go last, so the receiver already holds the cases they are about.
  for (let i = 0; i < votes.length; i += 1000) out.push(await pack(dataMsg([], send, votes.slice(i, i + 1000))));
  for (let i = 0; i < knocks.length; i += 200) out.push(await pack(dataMsg([], send, [], knocks.slice(i, i + 200))));
  const ru = extra.ru ?? [];
  for (let i = 0; i < ru.length; i += 500) out.push(await pack(dataMsg([], send, [], [], { ru: ru.slice(i, i + 500) })));
  const cr = extra.cr ?? [];
  for (let i = 0; i < cr.length; i += 1000) out.push(await pack(dataMsg([], send, [], [], { cr: cr.slice(i, i + 1000) })));
  return out;
}

export interface ApplyResult {
  added: number;
  updated: number;
  rejected: number; // bad data or signature
  skipped: number; // from a key I blocked, or a case I undid
  ids: string[]; // added and updated
  fresh: string[]; // added only: these got via
}

/**
 * Checks and merges incoming cases. The author's highest version wins; local flags are kept.
 * via marks the cases that reach this phone for the first time (provenance.ts). Cases from blocked keys and cases
 * I undid are skipped.
 */
export async function applyIncoming(wires: unknown[], myPk?: string, opts: { hd?: boolean; via?: Via } = {}): Promise<ApplyResult> {
  const res: ApplyResult = { added: 0, updated: 0, rejected: 0, skipped: 0, ids: [], fresh: [] };
  const blocked = new Set(await blockedKeys());
  const dropped = await loadDropped();
  const removed = await tombIndex();
  const now = Date.now();
  const checked: PetCase[] = [];
  for (const w of wires) {
    const c = await fromWire(w);
    if (!c || c.hops > MAX_HOPS) res.rejected++;
    else if (blocked.has(c.au) || (dropped[c.id] && dropped[c.id].exp > now) || isRemoved(c, removed)) res.skipped++;
    else checked.push(opts.hd === false ? { ...c, hd: null } : c);
  }
  const d = await db();
  const tx = d.transaction('cases', 'readwrite');
  const store = tx.objectStore('cases');
  const openBy = new Map<string, number>();
  for (const c of checked) {
    const e = await store.get(c.id);
    if (!e) {
      if (c.au !== MM_AUTHOR) {
        // Caps how many open cases one key can push into this phone.
        if (!openBy.has(c.au)) openBy.set(c.au, (await store.index('au').getAll(c.au)).filter((x) => x.st === 'A').length);
        const n = openBy.get(c.au)!;
        if (n >= MAX_OPEN_PER_AUTHOR) {
          res.rejected++;
          continue;
        }
        openBy.set(c.au, n + 1);
      }
      await store.put(opts.via ? { ...c, via: opts.via } : c);
      res.added++;
      res.ids.push(c.id);
      res.fresh.push(c.id);
      continue;
    }
    if (e.au !== c.au || (e.mine && c.au !== myPk)) {
      res.rejected++;
      continue;
    }
    const keep = { mine: e.mine, watch: e.watch, src: e.src, hops: Math.min(e.hops, c.hops), ...(e.via ? { via: e.via } : {}) };
    if (c.v > e.v) {
      // A newer version sent without its photos keeps the old ones only if the signed digests still match.
      const mm = c.au === MM_AUTHOR;
      const photo = c.photo ?? ((mm ? e.photoUrl === c.photoUrl : sameBytes(c.pd, e.pd)) ? e.photo : null);
      const hd = c.hd ?? (sameBytes(c.hdd, e.hdd) ? e.hd : null);
      await store.put({ ...c, ...keep, photo, hd, ph: c.ph ?? (mm && e.photoUrl === c.photoUrl ? e.ph : null), rx: Date.now() });
      res.updated++;
      res.ids.push(c.id);
    } else if (c.v === e.v && ((!e.photo && c.photo) || (!e.hd && c.hd) || (!e.gal && c.gal) || (!e.bx && c.bx) || (!e.xsig && c.xsig) || (!e.rsig && c.rsig) || (!e.osig && c.osig) || (!e.lsig && c.lsig))) {
      // Same version, but the peer had a photo, gallery, box, traits, breed, foster or links record this phone lacked (already checked in fromWire).
      const gal = e.gal ? { gal: e.gal, gsig: e.gsig } : { gal: c.gal, gsig: c.gsig };
      const box = e.bx ? { bx: e.bx, bsig: e.bsig } : { bx: c.bx, bsig: c.bsig };
      const traits = e.xsig || !c.xsig ? {} : { ...traitsOf(c), xsig: c.xsig };
      const breed = e.rsig || !c.rsig ? {} : { bid: c.bid, rsig: c.rsig };
      const foster = e.osig || !c.osig ? {} : { keep: c.keep, adopt: c.adopt, osig: c.osig };
      const links = e.lsig || !c.lsig ? {} : { links: c.links, lsig: c.lsig };
      await store.put({ ...e, photo: e.photo ?? c.photo, hd: e.hd ?? c.hd, ...gal, ...box, ...traits, ...breed, ...foster, ...links, hops: keep.hops });
      res.updated++;
    }
  }
  await tx.done;
  if (res.added || res.updated) changed();
  return res;
}

/**
 * Gallery photos this phone lacks, to ask a directly connected peer for. Thumbnails for every case;
 * HD copies only for cases I own or follow and their match candidates, so space goes where it helps.
 */
export async function wantList(hd: boolean): Promise<Uint8Array[]> {
  const d = await db();
  const cases = (await d.getAll('cases')).filter((c) => c.gal?.length && c.au !== MM_AUTHOR);
  const close = new Set<string>();
  if (hd) {
    for (const c of cases) if (c.mine || c.watch) close.add(c.id);
    for (const m of await d.getAll('matches')) if (!m.no) close.add(m.b);
  }
  const have = new Set(await d.getAllKeys('blobs'));
  const out: Uint8Array[] = [];
  const add = (x: Uint8Array | null) => {
    if (x && !have.has(toHex(x)) && out.length < MAX_WANT) {
      have.add(toHex(x));
      out.push(x);
    }
  };
  // Mine and followed first, then newest.
  for (const c of cases.sort((a, b) => b.mine + b.watch - a.mine - a.watch || b.t - a.t)) {
    for (const i of c.gal!) {
      add(i.d);
      if (close.has(c.id)) add(i.hd);
    }
  }
  return out;
}

/** Packs the photos the peer asked for that this phone holds, ~256 KB per message. */
export async function blobBatches(want: unknown, maxBytes = 256 * 1024): Promise<Uint8Array[]> {
  const list = Array.isArray(want) ? want.slice(0, MAX_WANT).filter((x): x is Uint8Array => x instanceof Uint8Array && x.length === 16) : [];
  const out: Uint8Array[] = [];
  let batch: Uint8Array[] = [];
  let size = 0;
  for (const d of list) {
    const b = await getBlob(d);
    if (!b) continue;
    if (batch.length && size + b.length > maxBytes) {
      out.push(await pack({ t: 'b', v: 1, b: batch } satisfies Blobs));
      batch = [];
      size = 0;
    }
    batch.push(b);
    size += b.length;
  }
  if (batch.length) out.push(await pack({ t: 'b', v: 1, b: batch } satisfies Blobs));
  return out;
}

/** The received bytes whose digest is one this phone asked for, each at most once. */
export async function checkBlobs(blobs: unknown, asked: Uint8Array[]): Promise<Uint8Array[]> {
  if (!Array.isArray(blobs)) return [];
  const wanted = new Set(asked.map(toHex));
  const keep: Uint8Array[] = [];
  for (const b of blobs) {
    if (!(b instanceof Uint8Array) || b.length > Math.max(MAX_PHOTO, MAX_HD)) continue;
    if (wanted.delete(toHex(await digest16(b)))) keep.push(own(b)); // own: a view would store the whole received buffer
  }
  return keep;
}

/** Stores the checked bytes. Returns how many were kept. */
export async function acceptBlobs(blobs: unknown, asked: Uint8Array[]): Promise<number> {
  const keep = await checkBlobs(blobs, asked);
  if (keep.length) {
    await putBlobs(keep);
    changed();
  }
  return keep.length;
}
