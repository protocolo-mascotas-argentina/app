import { cborEncode } from './codec';
import { changed, db, kvGet } from './db';
import { bloomHas, makeBloom, type BloomData } from './bloom';
import { own } from './bytes';
import { identity, sign, verify } from './identity';
import { DAY } from './geo';
import type { PetCase } from './types';

/**
 * Community votes on a possible match: anyone who looks at two cases can say "could be the same animal" (+1)
 * or "it is not" (-1). Each vote is signed by the voter's phone key and travels between phones like a case,
 * so the people who own the cases see what others think. One vote per phone per pair: the newest one wins,
 * and 0 takes a vote back. A vote is a hint for ranking, never proof: keys are free to make, so its weight is capped.
 */
export type Val = 1 | -1 | 0;

export interface Vote {
  p: string; // pair key: the two case ids in order, joined with "|"
  a: string;
  b: string;
  val: Val;
  t: number; // when it was cast, ms: the newer vote from the same phone replaces the older one
  au: string; // voter: Ed25519 public key (base64url)
  sig: Uint8Array;
  mine: 0 | 1; // local only
  rx: number; // local only: when this phone got it
}

export type VoteWire = [unknown[], Uint8Array];

export const MAX_VOTES_PER_VOTER = 300;
export const VOTE_TTL = 120 * DAY;
const FUTURE = DAY; // phone clocks drift; a vote from further ahead is refused
const CASE_ID = /^(?:[0-9A-HJKMNP-TV-Z]{26}|mm:\d{1,10})$/;
const PK = /^[A-Za-z0-9_-]{43}$/;

/** Same pair, same key, whichever case it was seen from. */
export function pairKey(x: string, y: string): [string, string, string] {
  const [a, b] = x < y ? [x, y] : [y, x];
  return [`${a}|${b}`, a, b];
}

export function voteTuple(v: Pick<Vote, 'a' | 'b' | 'val' | 't' | 'au'>): unknown[] {
  return ['v', 1, v.a, v.b, v.val, v.t, v.au];
}

export async function makeVote(x: string, y: string, val: Val, now = Date.now()): Promise<Vote> {
  const [p, a, b] = pairKey(x, y);
  const { pk } = await identity();
  const v = { p, a, b, val, t: now, au: pk };
  return { ...v, sig: await sign(cborEncode(voteTuple(v))), mine: 1, rx: now };
}

export const toVoteWire = (v: Vote): VoteWire => [voteTuple(v), v.sig];

/** Checks shape, clock and signature. Returns null if anything is off. */
export async function fromVoteWire(w: unknown, now = Date.now()): Promise<Vote | null> {
  if (!Array.isArray(w) || !Array.isArray(w[0]) || !(w[1] instanceof Uint8Array) || w[1].length !== 64) return null;
  const [t, sig] = w as VoteWire;
  if (t.length !== 7 || t[0] !== 'v' || t[1] !== 1) return null;
  const [, , a, b, val, tm, au] = t;
  if (typeof a !== 'string' || typeof b !== 'string' || !CASE_ID.test(a) || !CASE_ID.test(b) || !(a < b)) return null;
  if (val !== 1 && val !== -1 && val !== 0) return null;
  if (typeof tm !== 'number' || !Number.isInteger(tm) || tm < now - VOTE_TTL || tm > now + FUTURE) return null;
  if (typeof au !== 'string' || !PK.test(au)) return null;
  if (!(await verify(au, own(sig), cborEncode(t)))) return null;
  return { p: `${a}|${b}`, a, b, val, t: tm, au, sig: own(sig), mine: 0, rx: now };
}

/** Key in the votes Bloom filter: one per voter, pair and vote time. */
export const voteKey = (v: Pick<Vote, 'p' | 'au' | 't'>) => `${v.p}|${v.au}@${v.t}`;

export interface Tally {
  up: number;
  down: number;
  me: Val; // my own vote on this pair, 0 if none
}

/** Counts per pair. Taken-back votes (0) do not count. */
export function tally(votes: Vote[], myPk = ''): Map<string, Tally> {
  const out = new Map<string, Tally>();
  for (const v of votes) {
    let x = out.get(v.p);
    if (!x) out.set(v.p, (x = { up: 0, down: 0, me: 0 }));
    if (v.val === 1) x.up++;
    else if (v.val === -1) x.down++;
    if (v.au === myPk) x.me = v.val;
  }
  return out;
}

/**
 * How many points votes move a candidate in the ranking. Small and capped: enough to lift a borderline
 * candidate into view, never enough to outweigh the hard rules (species, time, distance) or the photo.
 */
export function voteBoost(t: Pick<Tally, 'up' | 'down'> | undefined): number {
  if (!t) return 0;
  return Math.max(-15, Math.min(15, 6 * (t.up - t.down)));
}

// ── storage ──────────────────────────────────────────────────

export const allVotes = async () => (await db()).getAll('votes');

/** Casts (or takes back, with 0) my vote on a pair. */
export async function castVote(x: string, y: string, val: Val): Promise<Vote> {
  const v = await makeVote(x, y, val);
  await (await db()).put('votes', v);
  changed();
  return v;
}

export interface VoteResult {
  added: number;
  rejected: number;
}

/**
 * Checks and stores incoming votes. A vote is kept only if this phone holds both cases (otherwise it helps
 * nobody here, and it would be a free way to fill the phone), and it is newer than what that voter said before.
 * Run it after the cases of the same message are stored.
 */
export async function applyVotes(wires: unknown, myPk = ''): Promise<VoteResult> {
  const res: VoteResult = { added: 0, rejected: 0 };
  if (!Array.isArray(wires) || !wires.length) return res;
  const checked: Vote[] = [];
  const blocked = new Set(await kvGet<string[]>('blocked', [])); // provenance.ts blockAuthor
  for (const w of wires.slice(0, 5000)) {
    const v = await fromVoteWire(w);
    // My own votes come back from peers: the copy on this phone is the truth.
    if (v && v.au !== myPk && !blocked.has(v.au)) checked.push(v);
    else res.rejected++;
  }
  const d = await db();
  const tx = d.transaction(['votes', 'cases'], 'readonly');
  const known = new Map<string, boolean>();
  const has = async (id: string) => {
    if (!known.has(id)) known.set(id, (await tx.objectStore('cases').getKey(id)) !== undefined);
    return known.get(id)!;
  };
  const keep: Vote[] = [];
  const byVoter = new Map<string, number>();
  for (const v of checked) {
    if (!(await has(v.a)) || !(await has(v.b))) {
      res.rejected++;
      continue;
    }
    const e = await tx.objectStore('votes').get([v.p, v.au]);
    if (e && e.t >= v.t) continue; // already have this one or a newer one
    if (!e) {
      if (!byVoter.has(v.au)) byVoter.set(v.au, await tx.objectStore('votes').index('au').count(v.au));
      const n = byVoter.get(v.au)!;
      if (n >= MAX_VOTES_PER_VOTER) {
        res.rejected++;
        continue;
      }
      byVoter.set(v.au, n + 1);
    }
    keep.push(v);
  }
  await tx.done;
  if (keep.length) {
    const wtx = d.transaction('votes', 'readwrite');
    for (const v of keep) await wtx.store.put(v);
    await wtx.done;
    res.added = keep.length;
    changed();
  }
  return res;
}

export const voteBloom = async (): Promise<BloomData> => makeBloom((await allVotes()).map(voteKey));

/**
 * Votes the peer lacks, on pairs where it cares about at least one of the cases. Mine first, then newest.
 * limit keeps a QR code short.
 */
export async function voteDelta(vb: BloomData | undefined, relevantCase: (c: PetCase) => boolean, limit = 3000): Promise<Vote[]> {
  if (!vb) return []; // older phone: does not understand votes
  const d = await db();
  const now = Date.now();
  const cases = new Map((await d.getAll('cases')).map((c) => [c.id, c]));
  return (await d.getAll('votes'))
    .filter((v) => now - v.t < VOTE_TTL && !bloomHas(vb, voteKey(v)))
    .filter((v) => {
      const a = cases.get(v.a), b = cases.get(v.b);
      return !!a && !!b && (relevantCase(a) || relevantCase(b));
    })
    .sort((x, y) => y.mine - x.mine || y.t - x.t)
    .slice(0, limit);
}

/** Drops votes that are too old or whose cases this phone no longer holds (my own expire too). */
export async function gcVotes(now = Date.now()): Promise<number> {
  const d = await db();
  const ids = new Set(await d.getAllKeys('cases'));
  const tx = d.transaction('votes', 'readwrite');
  let n = 0;
  for (const v of await tx.store.getAll()) {
    if (now - v.t > VOTE_TTL || !ids.has(v.a) || !ids.has(v.b)) {
      await tx.store.delete([v.p, v.au]);
      n++;
    }
  }
  await tx.done;
  return n;
}
