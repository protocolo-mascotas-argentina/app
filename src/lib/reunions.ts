import { cborEncode } from './codec';
import { changed, db, kvGet, kvSet } from './db';
import { bloomHas, makeBloom, type BloomData } from './bloom';
import { own } from './bytes';
import { identity, sign, verify } from './identity';
import { pairKey, type Vote } from './votes';
import type { PetCase } from './types';

/**
 * Co-signed reunions (docs/trust.md, phase 5). The owner of a lost case says "we found each other through this case":
 * that signs a record naming both cases and both authors. It travels like a vote, to phones holding either case. The
 * other case's author sees "¿confirmás?" and adds their signature, or says no and never sees it again. Only a record
 * with both signatures counts: on the person page, and as accuracy for the "Puede ser" votes cast on that pair before.
 *
 * Record: ['u', 1, a, b, auA, auB, t] with a < b (votes' pairKey order), t when it was started. Wire: [record, sigA,
 * sigB], each the record's author's Ed25519 signature or null while missing.
 */
export type ReunionWire = [unknown[], Uint8Array | null, Uint8Array | null];
export interface Reunion {
  p: string;
  a: string;
  b: string;
  auA: string;
  auB: string;
  t: number;
  sa: boolean; // auA signed
  sb: boolean; // auB signed
  w: ReunionWire;
}

export const MAX_REUNIONS = 2000;
export const QR_REUNIONS = 10;
const CASE_ID = /^(?:[0-9A-HJKMNP-TV-Z]{26}|mm:\d{1,10})$/;
const PK = /^[A-Za-z0-9_-]{43}$/;
const DAY = 86_400_000;

export const reunionTuple = (r: Pick<Reunion, 'a' | 'b' | 'auA' | 'auB' | 't'>): unknown[] => ['u', 1, r.a, r.b, r.auA, r.auB, r.t];
export const confirmed = (r: Reunion) => r.sa && r.sb;

const sigOk = (s: unknown): s is Uint8Array => s instanceof Uint8Array && s.length === 64;

/** A record with every signature present checked, or null if shape, clock or any signature is off, or none is there. */
export async function readReunion(w: unknown, now = Date.now()): Promise<Reunion | null> {
  if (!Array.isArray(w) || w.length !== 3 || !Array.isArray(w[0])) return null;
  const [t, s1, s2] = w as ReunionWire;
  if (t.length !== 7 || t[0] !== 'u' || t[1] !== 1) return null;
  const [, , a, b, auA, auB, tm] = t;
  if (typeof a !== 'string' || typeof b !== 'string' || !CASE_ID.test(a) || !CASE_ID.test(b) || !(a < b)) return null;
  if (typeof auA !== 'string' || typeof auB !== 'string' || !PK.test(auA) || !PK.test(auB) || auA === auB) return null;
  if (typeof tm !== 'number' || !Number.isInteger(tm) || tm > now + DAY || tm < 1_600_000_000_000) return null;
  if ((s1 !== null && !sigOk(s1)) || (s2 !== null && !sigOk(s2)) || (s1 === null && s2 === null)) return null;
  const msg = cborEncode(t);
  if (s1 && !(await verify(auA, own(s1), msg))) return null;
  if (s2 && !(await verify(auB, own(s2), msg))) return null;
  return { p: `${a}|${b}`, a, b, auA, auB, t: tm, sa: !!s1, sb: !!s2, w: [t, s1 ? own(s1) : null, s2 ? own(s2) : null] };
}

/** Same pair: the record with more signatures, then the older one. Same record: both signatures. */
export function mergeReunion(x: Reunion | undefined, y: Reunion): Reunion {
  if (!x) return y;
  const same = x.auA === y.auA && x.auB === y.auB && x.t === y.t;
  if (same) {
    const w: ReunionWire = [x.w[0], x.w[1] ?? y.w[1], x.w[2] ?? y.w[2]];
    return { ...x, sa: !!w[1], sb: !!w[2], w };
  }
  const n = (r: Reunion) => +r.sa + +r.sb;
  return n(y) > n(x) || (n(y) === n(x) && y.t < x.t) ? y : x;
}

// ── storage ──────────────────────────────────────────────────

export const loadReunionWires = () => kvGet<Record<string, ReunionWire>>('reunions', {});

export async function loadReunions(now = Date.now()): Promise<Reunion[]> {
  const out: Reunion[] = [];
  for (const w of Object.values(await loadReunionWires())) {
    const r = await readReunion(w, now);
    if (r) out.push(r);
  }
  return out;
}

async function save(list: Iterable<Reunion>) {
  const all = [...list].sort((x, y) => +confirmed(y) - +confirmed(x) || y.t - x.t).slice(0, MAX_REUNIONS);
  await kvSet('reunions', Object.fromEntries(all.map((r) => [r.p, r.w])));
  changed();
}

/** Pairs I said no to: their question does not come back. */
export const loadDeclined = () => kvGet<string[]>('reunionNo', []);

/** Two cases that can make a reunion: one lost, the other found or seen, by two different people. */
export function canPair(mine: PetCase, other: PetCase, me: string, mmAuthor: string): boolean {
  if (other.au === me || other.au === mmAuthor || mine.au !== me) return false;
  return (mine.kind === 'L') !== (other.kind === 'L');
}

/** Starts a reunion between my case and theirs, signed by me. */
export async function startReunion(mine: PetCase, other: PetCase, now = Date.now()): Promise<Reunion> {
  const { pk } = await identity();
  const [p, a, b] = pairKey(mine.id, other.id);
  const [auA, auB] = a === mine.id ? [pk, other.au] : [other.au, pk];
  const t = reunionTuple({ a, b, auA, auB, t: now });
  const sig = await sign(cborEncode(t));
  const r: Reunion = { p, a, b, auA, auB, t: now, sa: auA === pk, sb: auB === pk, w: [t, auA === pk ? sig : null, auB === pk ? sig : null] };
  const all = new Map((await loadReunions(now)).map((x) => [x.p, x]));
  all.set(p, mergeReunion(all.get(p), r)); // one already there with the other's signature wins: confirm that instead
  await save(all.values());
  return all.get(p)!;
}

/** Adds my signature to a reunion naming one of my cases. */
export async function confirmReunion(p: string, now = Date.now()): Promise<Reunion | null> {
  const { pk } = await identity();
  const all = new Map((await loadReunions(now)).map((x) => [x.p, x]));
  const r = all.get(p);
  if (!r || (r.auA !== pk && r.auB !== pk)) return null;
  const sig = await sign(cborEncode(r.w[0]));
  const w: ReunionWire = r.auA === pk ? [r.w[0], sig, r.w[2]] : [r.w[0], r.w[1], sig];
  const done = { ...r, sa: !!w[1], sb: !!w[2], w };
  all.set(p, done);
  await save(all.values());
  return done;
}

export async function declineReunion(p: string): Promise<void> {
  const no = await loadDeclined();
  if (!no.includes(p)) await kvSet('reunionNo', [...no, p].slice(-1000));
  changed();
}

/**
 * Checks and keeps incoming records: only if this phone holds one of the two cases, and every case it holds was
 * written by the key the record names for it. Blocked authors are left out. Run after the cases of the same message.
 */
export async function applyReunions(wires: unknown, now = Date.now()): Promise<number> {
  if (!Array.isArray(wires) || !wires.length) return 0;
  const d = await db();
  const blocked = new Set(await kvGet<string[]>('blocked', []));
  const all = new Map((await loadReunions(now)).map((x) => [x.p, x]));
  let n = 0;
  for (const w of wires.slice(0, 2000)) {
    const r = await readReunion(w, now);
    if (!r || blocked.has(r.auA) || blocked.has(r.auB)) continue;
    const [ca, cb] = await Promise.all([d.get('cases', r.a), d.get('cases', r.b)]);
    if ((!ca && !cb) || (ca && ca.au !== r.auA) || (cb && cb.au !== r.auB)) continue;
    const e = all.get(r.p);
    const m = mergeReunion(e, r);
    if (e && m.w[1] === e.w[1] && m.w[2] === e.w[2] && m.t === e.t) continue;
    all.set(r.p, m);
    n++;
  }
  if (n) await save(all.values());
  return n;
}

/** Bloom key: changes when a signature is added, so the second signature travels too. */
export const reunionKey = (r: Reunion) => `${r.p}@${r.t}#${+r.sa + +r.sb}`;
export const reunionBloom = async (): Promise<BloomData> => makeBloom((await loadReunions()).map(reunionKey));

/** Records the peer lacks on pairs it cares about. Missing filter: an older phone that does not understand them. */
export async function reunionDelta(rb: BloomData | undefined, relevantCase: (c: PetCase) => boolean, limit = 2000): Promise<ReunionWire[]> {
  if (!rb) return [];
  const d = await db();
  const out: Reunion[] = [];
  for (const r of await loadReunions()) {
    if (bloomHas(rb, reunionKey(r))) continue;
    const [ca, cb] = await Promise.all([d.get('cases', r.a), d.get('cases', r.b)]);
    if ((ca && relevantCase(ca)) || (cb && relevantCase(cb))) out.push(r);
  }
  return out.sort((x, y) => +confirmed(y) - +confirmed(x) || y.t - x.t).slice(0, limit).map((r) => r.w);
}

/** Records about these cases, for a case file. */
export async function reunionsFor(ids: Iterable<string>): Promise<ReunionWire[]> {
  const set = new Set(ids);
  return (await loadReunions()).filter((r) => set.has(r.a) || set.has(r.b)).map((r) => r.w);
}

/** Drops records neither of whose cases this phone holds any more. Runs at start. */
export async function gcReunions(ids: Set<string>): Promise<void> {
  const all = await loadReunions();
  const keep = all.filter((r) => ids.has(r.a) || ids.has(r.b));
  if (keep.length !== all.length) await save(keep);
}

// ── reading ──────────────────────────────────────────────────

/** Reunions waiting for my signature on one of my cases, and not declined. */
export function waitingForMe(list: Reunion[], me: string, declined: string[]): Reunion[] {
  const no = new Set(declined);
  return list.filter((r) => !no.has(r.p) && ((r.auA === me && !r.sa) || (r.auB === me && !r.sb)));
}

/** My case and the other one of a record, by id. */
export const sides = (r: Reunion, me: string) => (r.auA === me ? { mine: r.a, other: r.b, them: r.auB } : { mine: r.b, other: r.a, them: r.auA });

/** Reunions both sides confirmed that this key took part in. */
export const reunionsOf = (pk: string, list: Reunion[]) => list.filter((r) => confirmed(r) && (r.auA === pk || r.auB === pk));

/** "Puede ser" votes this key cast on a pair before both sides confirmed it was the same animal. */
export function rightVotes(pk: string, votes: Vote[], list: Reunion[]): number {
  const when = new Map(list.filter(confirmed).map((r) => [r.p, r.t]));
  return votes.filter((v) => v.au === pk && v.val === 1 && when.has(v.p) && v.t < when.get(v.p)!).length;
}
