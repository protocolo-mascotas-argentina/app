import { cborEncode } from './codec';
import { changed, db, deleteCase, kvGet, kvSet } from './db';
import { own, toB64url } from './bytes';
import { identity, sign, verify } from './identity';
import { DAY } from './geo';
import { MM_AUTHOR } from './wire';
import { blockSender } from './knocks';
import { loadContacts, saveContacts, withContact } from './contacts';
import type { PetCase, Via, ViaKind } from './types';
import { countArrivalIds } from './stats';

/**
 * Where each case came from, so a bad batch can be undone (docs/trust.md, phase 1).
 *
 * A live sync proves both keys: each side signs the other's random nonce. A case file is signed by whoever
 * packed it. Anything else (an old phone, a single case read from a QR) is anonymous. The record is local
 * only: it never travels and nobody signs it but the phones in that one exchange.
 */

// ── handshake ────────────────────────────────────────────────

export const NONCE_BYTES = 16;
export const newNonce = () => crypto.getRandomValues(new Uint8Array(NONCE_BYTES));

/** What each side signs: the other side's nonce, its own key, the other side's key. */
export const proofTuple = (peerNonce: Uint8Array, myPk: string, peerPk: string): unknown[] => ['h', 1, peerNonce, myPk, peerPk];

/** My proof for a peer that showed me its nonce and key. */
export async function makeProof(peerNonce: Uint8Array, peerPk: string): Promise<Uint8Array> {
  const { pk } = await identity();
  return sign(cborEncode(proofTuple(peerNonce, pk, peerPk)));
}

/** True if the peer that claims peerPk signed my nonce, addressed to me. */
export async function checkProof(ps: unknown, myNonce: Uint8Array | null, peerPk: unknown, myPk: string): Promise<boolean> {
  if (!myNonce || !(ps instanceof Uint8Array) || ps.length !== 64 || typeof peerPk !== 'string' || peerPk === myPk) return false;
  return verify(peerPk, own(ps), cborEncode(proofTuple(myNonce, peerPk, myPk)));
}

/** A case file's packer signs what is inside: the same arrays, CBOR-encoded, so the receiver can check it as-is. */
export const fileTuple = (pk: string, body: unknown[]): unknown[] => ['f', 1, pk, body];

export async function signFile(body: unknown[]): Promise<{ pk: string; ps: Uint8Array }> {
  const { pk } = await identity();
  return { pk, ps: await sign(cborEncode(fileTuple(pk, body))) };
}

export async function checkFile(pk: unknown, ps: unknown, body: unknown[]): Promise<string | null> {
  if (typeof pk !== 'string' || !(ps instanceof Uint8Array) || ps.length !== 64) return null;
  return (await verify(pk, own(ps), cborEncode(fileTuple(pk, body)))) ? pk : null;
}

// ── sessions ─────────────────────────────────────────────────

/** One exchange that brought cases: which ones arrived first through it, and from whom. */
export interface Session {
  s: string; // id, also in each case's via.s
  t: number; // when
  p: string | null; // peer key, when proven
  k: ViaKind;
  how: string; // "QR", "conexión directa", "archivo": shown as-is
  ids: string[]; // cases that first reached this phone in this session
}

export const SESSION_TTL = 30 * DAY;
export const MAX_SESSIONS = 60;

export const newSessionId = () => toB64url(crypto.getRandomValues(new Uint8Array(9)));

export const loadSessions = () => kvGet<Session[]>('sessions', []);

/** Drops sessions past their time or past the cap, newest kept. */
export function pruneSessions(list: Session[], now = Date.now()): Session[] {
  return list.filter((x) => now - x.t < SESSION_TTL && x.ids.length).sort((a, b) => b.t - a.t).slice(0, MAX_SESSIONS);
}

/** Saves a session (or adds to one already saved with the same id). */
export async function saveSession(x: Session): Promise<void> {
  if (!x.ids.length) return;
  const list = await loadSessions();
  const e = list.find((y) => y.s === x.s);
  if (e) {
    e.ids = [...new Set([...e.ids, ...x.ids])];
    e.p ??= x.p;
    if (x.k !== 'anon') e.k = x.k;
  } else list.push(x);
  await kvSet('sessions', pruneSessions(list));
  await countBrought(x.p, x.ids.length);
  void countArrivalIds(x.ids, x.how);
  changed();
}

/** A key that proved itself in a live sync: "visto en persona" in my contacts, named or not (contacts.ts). */
export async function markMet(pk: string, now = Date.now()): Promise<void> {
  const { pk: me } = await identity();
  if (pk === me) return;
  const all = await loadContacts();
  await saveContacts(withContact(all, pk, { met: now }, all[pk]?.t ?? now));
  changed();
}

export const viaOf = (x: Pick<Session, 's' | 'p' | 'k'>): Via => ({ s: x.s, p: x.p, k: x.k });

// ── per-author summary ───────────────────────────────────────

export interface AuthorRow {
  au: string;
  ids: string[]; // their cases from this session still on the phone
  isNew: boolean; // no case of theirs reached this phone before this session
  many: boolean; // a new author who brought more than MANY_NEW cases at once
}

export const MANY_NEW = 5;

/** Who brought what in a session. New authors with many cases first, then by count. Mine and site posts are left out. */
export function summarize(session: Pick<Session, 's' | 'ids'>, cases: PetCase[], myPk = ''): AuthorRow[] {
  const inSession = new Set(session.ids);
  const by = new Map<string, AuthorRow>();
  const before = new Set<string>();
  for (const c of cases) {
    if (c.au === MM_AUTHOR || c.au === myPk) continue;
    if (inSession.has(c.id) && c.via?.s === session.s) {
      const r = by.get(c.au) ?? { au: c.au, ids: [], isNew: true, many: false };
      r.ids.push(c.id);
      by.set(c.au, r);
    } else before.add(c.au);
  }
  const out = [...by.values()];
  for (const r of out) {
    r.isNew = !before.has(r.au);
    r.many = r.isNew && r.ids.length > MANY_NEW;
  }
  return out.sort((a, b) => +b.many - +a.many || b.ids.length - a.ids.length || (a.au < b.au ? -1 : 1));
}

// ── undo ─────────────────────────────────────────────────────

/** Cases undone stay out: a peer would otherwise send them again at the next sync. Kept until the case would expire. */
export interface Dropped {
  v: number; // version dropped; a newer one is refused too
  exp: number;
}
export const MAX_DROPPED = 3000;

export const loadDropped = () => kvGet<Record<string, Dropped>>('dropped', {});

export function pruneDropped(d: Record<string, Dropped>, now = Date.now()): Record<string, Dropped> {
  const live = Object.entries(d).filter(([, x]) => x.exp > now);
  return Object.fromEntries(live.sort((a, b) => b[1].exp - a[1].exp).slice(0, MAX_DROPPED));
}

/** Keys for the "what I have" Bloom filter, so peers do not offer what this phone undid (haveKey without parts). */
export const droppedKeys = (d: Record<string, Dropped>) => Object.entries(d).map(([id, x]) => `${id}@${x.v}`);

/** Deletes cases (never mine, never followed), remembers them as dropped and counts them against whoever brought them. */
async function drop(cases: PetCase[]): Promise<number> {
  const gone = cases.filter((c) => !c.mine && !c.watch && c.au !== MM_AUTHOR);
  if (!gone.length) return 0;
  const dropped = await loadDropped();
  const carriers = new Map<string, number>();
  for (const c of gone) {
    dropped[c.id] = { v: c.v, exp: c.exp };
    if (c.via?.p) carriers.set(c.via.p, (carriers.get(c.via.p) ?? 0) + 1);
    await deleteCase(c.id);
  }
  await kvSet('dropped', pruneDropped(dropped));
  for (const [p, n] of carriers) await countUndone(p, n);
  changed();
  return gone.length;
}

/** Undoes a whole session: every case that first arrived through it. Updates to cases already here stay. */
export async function undoSession(s: string): Promise<number> {
  const cases = (await (await db()).getAll('cases')).filter((c) => c.via?.s === s);
  const n = await drop(cases);
  await kvSet('sessions', (await loadSessions()).filter((x) => x.s !== s));
  changed();
  return n;
}

/** Drops one case and keeps it out (after reporting it, for one). */
export const dropCase = (c: PetCase) => drop([c]);

/** Undoes every case a peer brought first, in any session still on this phone. */
export async function undoCarrier(p: string): Promise<number> {
  return drop((await (await db()).getAll('cases')).filter((c) => c.via?.p === p));
}

/** Undoes one author's cases from one session. */
export async function undoAuthorInSession(s: string, au: string): Promise<number> {
  const cases = await (await db()).getAllFromIndex('cases', 'au', au);
  return drop(cases.filter((c) => c.via?.s === s));
}

// ── carriers (local only, never travels) ─────────────────────

/** How many cases each proven peer brought first, and how many of those I undid or blocked. */
export interface Carried {
  n: number;
  x: number;
}

export const loadCarriers = () => kvGet<Record<string, Carried>>('carriers', {});

async function bump(p: string | null, field: keyof Carried, by: number) {
  if (!p || by <= 0) return;
  const all = await loadCarriers();
  const e = all[p] ?? { n: 0, x: 0 };
  e[field] += by;
  all[p] = e;
  // A cap keeps it small: the 500 peers seen most.
  const keep = Object.entries(all).sort((a, b) => b[1].n - a[1].n).slice(0, 500);
  await kvSet('carriers', Object.fromEntries(keep));
}
const countBrought = (p: string | null, n: number) => bump(p, 'n', n);
const countUndone = (p: string, n: number) => bump(p, 'x', n);

// ── block ────────────────────────────────────────────────────

/**
 * Blocks a key everywhere: its knocks (as before), its cases and its votes leave this phone and are refused from now
 * on. My own cases are never touched. Counted against whoever brought the cases.
 */
export async function blockAuthor(pk: string, caseId?: string): Promise<number> {
  const { pk: me } = await identity();
  if (pk === me || pk === MM_AUTHOR) return 0;
  await blockSender(pk, caseId);
  const d = await db();
  const cases = (await d.getAllFromIndex('cases', 'au', pk)).filter((c) => !c.mine);
  const carriers = new Map<string, number>();
  for (const c of cases) {
    if (c.via?.p) carriers.set(c.via.p, (carriers.get(c.via.p) ?? 0) + 1);
    await deleteCase(c.id);
  }
  for (const [p, n] of carriers) await countUndone(p, n);
  const tx = d.transaction('votes', 'readwrite');
  for (const k of await tx.store.index('au').getAllKeys(pk)) await tx.store.delete(k);
  await tx.done;
  changed();
  return cases.length;
}

// ── backup ───────────────────────────────────────────────────

const str = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length < 200;
const pos = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;
const KINDS: ViaKind[] = ['peer', 'file', 'anon'];

/** A backup's sessions into mine: same id joins its case lists, the rest are added; then pruned. Junk is ignored. */
export function mergeSessions(mine: Session[], theirs: unknown, now = Date.now()): Session[] {
  const out = new Map(mine.map((x) => [x.s, { ...x, ids: [...x.ids] }]));
  for (const x of Array.isArray(theirs) ? theirs : []) {
    if (!x || !str(x.s) || !pos(x.t) || !Array.isArray(x.ids)) continue;
    const ids = x.ids.filter(str).slice(0, 5000);
    const e = out.get(x.s);
    if (e) e.ids = [...new Set([...e.ids, ...ids])];
    else out.set(x.s, { s: x.s, t: x.t, p: str(x.p) ? x.p : null, k: KINDS.includes(x.k) ? x.k : 'anon', how: typeof x.how === 'string' ? x.how.slice(0, 40) : '', ids });
  }
  return pruneSessions([...out.values()], now);
}

/** A backup's undone cases into mine: per case, the higher version and later expiry stay. */
export function mergeDropped(mine: Record<string, Dropped>, theirs: unknown, now = Date.now()): Record<string, Dropped> {
  const out = { ...mine };
  if (theirs && typeof theirs === 'object') {
    for (const [id, x] of Object.entries(theirs as Record<string, unknown>)) {
      const d = x as Partial<Dropped> | null;
      if (!str(id) || !d || !pos(d.v) || !pos(d.exp)) continue;
      const e = out[id];
      out[id] = e ? { v: Math.max(e.v, d.v), exp: Math.max(e.exp, d.exp) } : { v: d.v, exp: d.exp };
    }
  }
  return pruneDropped(out, now);
}

/** A backup's carrier counts into mine: the higher count per field, so restoring on the same phone never doubles them. */
export function mergeCarriers(mine: Record<string, Carried>, theirs: unknown): Record<string, Carried> {
  const out = { ...mine };
  if (theirs && typeof theirs === 'object') {
    for (const [p, x] of Object.entries(theirs as Record<string, unknown>)) {
      const c = x as Partial<Carried> | null;
      if (!str(p) || !c || !pos(c.n) || !pos(c.x)) continue;
      const e = out[p] ?? { n: 0, x: 0 };
      out[p] = { n: Math.max(e.n, c.n), x: Math.max(e.x, c.x) };
    }
  }
  return Object.fromEntries(Object.entries(out).sort((a, b) => b[1].n - a[1].n).slice(0, 500));
}

/** Restores provenance from a backup file (backup.ts). */
export async function importProvenance(data: { sessions?: unknown; dropped?: unknown; carriers?: unknown }): Promise<void> {
  if (data.sessions) await kvSet('sessions', mergeSessions(await loadSessions(), data.sessions));
  if (data.dropped) await kvSet('dropped', mergeDropped(await loadDropped(), data.dropped));
  if (data.carriers) await kvSet('carriers', mergeCarriers(await loadCarriers(), data.carriers));
}
