import { cborDecode, cborEncode } from './codec';
import { changed, db, kvGet, kvSet } from './db';
import { bloomHas, makeBloom, type BloomData } from './bloom';
import { own } from './bytes';
import { identity, sign, verify } from './identity';
import { boxKey, seal, unseal, BOX_OVERHEAD } from './box';
import { DAY } from './geo';
import { MAX_CONTACT } from './contact';
import type { PetCase } from './types';
import { countKnockOut, countKnocksIn } from './stats';

/**
 * Knocks: how someone reaches the owner of a case without the owner publishing a contact.
 * The finder writes their own contact and a note, encrypted to the box key in the owner's case, and signs it
 * with their phone key. The knock then travels phone to phone in every sync, like a vote, carried by phones
 * that hold the case, until it reaches the owner. Relaying phones see only "case X got a knock from key Y".
 *
 * The owner answers with a reply (re = the finder's key): one or more of their private channels, encrypted to
 * the box key the finder put inside the knock. Only the case author may send replies.
 */
export interface KnockBody {
  c: string; // contact text (channels, same format as a case's contact slot)
  n: string; // note
  k?: Uint8Array; // sender's box public key, so the owner can reply (knocks only)
  m?: string; // sender's own related case id, if any
}

export interface Knock {
  k: string; // key: `${au}@${t}`
  c: string; // case id
  re: string | null; // null: to the case author. Otherwise the recipient's phone key (a reply from the author)
  t: number;
  au: string; // sender's phone key
  box: Uint8Array;
  sig: Uint8Array;
  // Local only:
  mine: 0 | 1;
  seen: 0 | 1;
  rx: number;
  body: KnockBody | null; // opened, on the sender's and the recipient's phone only
  up?: 1; // mine, handed to the misionmascota.org relay (lib/relay.ts)
}

export type KnockWire = [unknown[], Uint8Array];

export const KNOCK_TTL = 60 * DAY;
export const MAX_KNOCKS_PER_SENDER = 20;
export const MAX_KNOCKS_PER_TARGET = 5; // per sender, case and recipient
export const MAX_NOTE = 500;
export const MAX_BOX = 1200;
const FUTURE = DAY;
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const PK = /^[A-Za-z0-9_-]{43}$/;

export const knockTuple = (x: Pick<Knock, 'c' | 're' | 't' | 'au' | 'box'>): unknown[] => ['k', 1, x.c, x.re, x.t, x.au, x.box];
export const toKnockWire = (x: Knock): KnockWire => [knockTuple(x), x.sig];
export const knockKey = (x: Pick<Knock, 'au' | 't'>) => `${x.au}@${x.t}`;

/** Checks shape, clock and signature. Null if anything is off. */
export async function fromKnockWire(w: unknown, now = Date.now()): Promise<Knock | null> {
  if (!Array.isArray(w) || !Array.isArray(w[0]) || !(w[1] instanceof Uint8Array) || w[1].length !== 64) return null;
  const [t, sig] = w as KnockWire;
  if (t.length !== 7 || t[0] !== 'k' || t[1] !== 1) return null;
  const [, , c, re, tm, au, box] = t;
  if (typeof c !== 'string' || !ULID.test(c)) return null;
  if (re !== null && (typeof re !== 'string' || !PK.test(re))) return null;
  if (typeof tm !== 'number' || !Number.isInteger(tm) || tm < now - KNOCK_TTL || tm > now + FUTURE) return null;
  if (typeof au !== 'string' || !PK.test(au) || au === re) return null;
  if (!(box instanceof Uint8Array) || box.length < BOX_OVERHEAD || box.length > MAX_BOX) return null;
  if (!(await verify(au, own(sig), cborEncode(t)))) return null;
  return { k: knockKey({ au, t: tm }), c, re: re as string | null, t: tm, au, box: own(box), sig: own(sig), mine: 0, seen: 0, rx: now, body: null };
}

/** Reads an opened box. Null if it is not a body this app writes. */
export function readBody(plain: Uint8Array | null): KnockBody | null {
  if (!plain) return null;
  try {
    const b = cborDecode(plain) as Partial<KnockBody>;
    if (typeof b?.c !== 'string' || b.c.length > MAX_CONTACT || typeof b.n !== 'string' || b.n.length > MAX_NOTE) return null;
    const out: KnockBody = { c: b.c, n: b.n };
    if (b.k instanceof Uint8Array && b.k.length === 32) out.k = own(b.k);
    if (typeof b.m === 'string' && ULID.test(b.m)) out.m = b.m;
    return out;
  } catch {
    return null;
  }
}

/**
 * Writes a knock (to the author of case) or a reply (to: the finder's phone key and box key).
 * The note and contact are trimmed to fit; the caller checks there is something to send.
 */
export async function makeKnock(
  c: Pick<PetCase, 'id' | 'au' | 'bx'>,
  body: { c: string; n: string; m?: string | null },
  to?: { pk: string; box: Uint8Array },
  now = Date.now(),
): Promise<Knock> {
  const dest = to ? to.box : c.bx;
  if (!dest) throw new Error('El dueño de este caso usa una versión que no recibe avisos');
  const me = await identity();
  const full: KnockBody = { c: body.c.slice(0, MAX_CONTACT), n: body.n.slice(0, MAX_NOTE) };
  if (!to) full.k = (await boxKey()).pub;
  if (body.m) full.m = body.m;
  const x = { c: c.id, re: to ? to.pk : null, t: now, au: me.pk, box: await seal(dest, cborEncode(full)) };
  return { ...x, k: knockKey(x), sig: await sign(cborEncode(knockTuple(x))), mine: 1, seen: 1, rx: now, body: full };
}

// ── storage ──────────────────────────────────────────────────

export const allKnocks = async () => (await db()).getAll('knocks');

export async function sendKnock(x: Knock): Promise<void> {
  await (await db()).put('knocks', x);
  void countKnockOut();
  changed();
}

export const blockedKeys = () => kvGet<string[]>('blocked', []);

/** When and on which case a sender was blocked, so the list in settings says who they were. Local only. */
export interface BlockedInfo {
  t: number;
  c?: string;
}
export const blockedInfo = () => kvGet<Record<string, BlockedInfo>>('blockedMeta', {});

/** Keeps only the info of keys still blocked. */
export async function saveBlockedInfo(info: Record<string, BlockedInfo>, keys: string[]): Promise<void> {
  await kvSet('blockedMeta', Object.fromEntries(keys.filter((k) => info[k]).map((k) => [k, info[k]])));
}

/** Stops showing and carrying a sender's knocks on this phone. */
export async function blockSender(pk: string, caseId?: string): Promise<void> {
  let list = await blockedKeys();
  if (!list.includes(pk)) await kvSet('blocked', (list = [...list, pk].slice(-500)));
  const info = await blockedInfo();
  await saveBlockedInfo({ ...info, [pk]: { t: Date.now(), ...(caseId ? { c: caseId } : {}) } }, list);
  const d = await db();
  const tx = d.transaction('knocks', 'readwrite');
  for (const k of await tx.store.index('au').getAllKeys(pk)) await tx.store.delete(k);
  await tx.done;
  changed();
}

/** Lets a blocked sender's knocks show and travel again. Knocks dropped when blocking come back only if a phone or the relay sends them again. */
export async function unblockSender(pk: string): Promise<void> {
  const list = (await blockedKeys()).filter((x) => x !== pk);
  await kvSet('blocked', list);
  await saveBlockedInfo(await blockedInfo(), list);
  changed();
}

export async function markKnocksSeen(keys: string[]): Promise<void> {
  if (!keys.length) return;
  const tx = (await db()).transaction('knocks', 'readwrite');
  for (const k of keys) {
    const x = await tx.store.get(k);
    if (x && !x.seen) await tx.store.put({ ...x, seen: 1 });
  }
  await tx.done;
  changed();
}

/** True if this knock is addressed to me: a knock on my case, or a reply to me. */
export const forMe = (x: Pick<Knock, 're' | 'au'>, c: Pick<PetCase, 'mine' | 'au'> | undefined, myPk: string) =>
  x.au !== myPk && (x.re === myPk || (x.re === null && !!c?.mine && c.au === myPk));

export interface KnockResult {
  added: number;
  rejected: number;
  fresh: Knock[]; // new ones addressed to me
}

/**
 * Checks and stores incoming knocks. Kept only when this phone holds the open case they are about (so they
 * spread where the case spreads, and a stranger cannot fill the phone), within the caps, and not from a
 * blocked key. Knocks for me are opened on arrival. Run it after the cases of the same message are stored.
 */
export async function applyKnocks(wires: unknown, myPk: string): Promise<KnockResult> {
  const res: KnockResult = { added: 0, rejected: 0, fresh: [] };
  if (!Array.isArray(wires) || !wires.length) return res;
  const now = Date.now();
  const blocked = new Set(await blockedKeys());
  const checked: Knock[] = [];
  for (const w of wires.slice(0, 3000)) {
    const x = await fromKnockWire(w, now);
    if (x && x.au !== myPk && !blocked.has(x.au)) checked.push(x);
    else res.rejected++;
  }
  if (!checked.length) return res;
  const d = await db();
  const tx = d.transaction(['knocks', 'cases'], 'readonly');
  const cases = new Map<string, PetCase | undefined>();
  const caseOf = async (id: string) => {
    if (!cases.has(id)) cases.set(id, await tx.objectStore('cases').get(id));
    return cases.get(id);
  };
  const bySender = new Map<string, Knock[]>();
  const keep: Knock[] = [];
  for (const x of checked) {
    const c = await caseOf(x.c);
    // Open cases only; a reply must come from the case author.
    if (!c || c.st !== 'A' || c.exp < now || (x.re !== null && x.au !== c.au) || (x.re === null && x.au === c.au)) {
      res.rejected++;
      continue;
    }
    if (await tx.objectStore('knocks').getKey(x.k)) continue;
    if (!bySender.has(x.au)) bySender.set(x.au, await tx.objectStore('knocks').index('au').getAll(x.au));
    const theirs = bySender.get(x.au)!;
    const author = x.au === c.au;
    if ((!author && theirs.length >= MAX_KNOCKS_PER_SENDER) || theirs.filter((o) => o.c === x.c && o.re === x.re).length >= MAX_KNOCKS_PER_TARGET) {
      res.rejected++;
      continue;
    }
    theirs.push(x);
    keep.push(x);
  }
  await tx.done;
  if (!keep.length) return res;
  const me = await boxKey();
  for (const x of keep) {
    if (forMe(x, cases.get(x.c), myPk)) {
      x.body = readBody(await unseal(me, x.box));
      res.fresh.push(x);
    }
  }
  const wtx = d.transaction('knocks', 'readwrite');
  for (const x of keep) await wtx.store.put(x);
  await wtx.done;
  res.added = keep.length;
  changed();
  return res;
}

export const knockBloom = async (): Promise<BloomData> => makeBloom((await allKnocks()).map((x) => x.k));

/** Knocks the peer lacks on cases it cares about. Mine first, then newest. */
export async function knockDelta(kb: BloomData | undefined, relevantCase: (c: PetCase) => boolean, limit = 1000): Promise<Knock[]> {
  if (!kb) return []; // older phone: does not understand knocks
  const d = await db();
  const now = Date.now();
  const cases = new Map((await d.getAll('cases')).map((c) => [c.id, c]));
  return (await d.getAll('knocks'))
    .filter((x) => now - x.t < KNOCK_TTL && !bloomHas(kb, x.k))
    .filter((x) => {
      const c = cases.get(x.c);
      return !!c && c.st === 'A' && relevantCase(c);
    })
    .sort((a, b) => b.mine - a.mine || b.t - a.t)
    .slice(0, limit);
}

/** Drops knocks that are too old or whose case is gone or closed. */
export async function gcKnocks(now = Date.now()): Promise<number> {
  const d = await db();
  const open = new Set((await d.getAll('cases')).filter((c) => c.st === 'A').map((c) => c.id));
  const tx = d.transaction('knocks', 'readwrite');
  let n = 0;
  for (const x of await tx.store.getAll()) {
    if (now - x.t > KNOCK_TTL || !open.has(x.c)) {
      await tx.store.delete(x.k);
      n++;
    }
  }
  await tx.done;
  return n;
}

/** A notice for knocks that just reached me. */
export async function notifyKnocks(fresh: Knock[]): Promise<void> {
  void countKnocksIn(fresh.length);
  if (!fresh.length || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const reg = await navigator.serviceWorker?.getRegistration();
  for (const x of fresh.slice(0, 3)) {
    const title = x.re ? 'El dueño te respondió' : 'Alguien te avisó por tu caso';
    const body = x.body?.n?.slice(0, 120) || 'Abrí la app para verlo';
    const opts = { body, icon: './icons/icon-192.png', tag: `knock|${x.k}`, data: { url: `./#/caso/${x.c}` } };
    if (reg) await reg.showNotification(title, opts);
    else new Notification(title, opts);
  }
}
