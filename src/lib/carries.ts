import { cborEncode } from './codec';
import { changed, db, kvGet, kvSet } from './db';
import { bloomHas, makeBloom, type BloomData } from './bloom';
import { own } from './bytes';
import { identity, sign, verify } from './identity';
import { isoWeek, weeksAgo } from './receipts';
import type { PetCase } from './types';

/**
 * Carry receipts (docs/spread.md, phase A). When a case that has a post on misionmascota.org reaches a phone for the
 * first time in a live sync where both keys proved themselves, the two phones co-sign "giver passed this case to
 * receiver in this ISO week". The giver signs first, beside the case it sends, naming the peer's key from its hello
 * (no proof needed: without the receiver's signature the record is worth nothing); the receiver adds its signature
 * only if the case was new to it and the giver's key proved itself in that sync.
 *
 * Complete records then travel like reunions, to phones that hold the case, so they reach the family (who sees how far
 * the case went) and, later, misionmascota.org, where new carriers light network velitas (phase B).
 *
 * Record: ['c', 1, caseId, petId, giver, receiver, week]. Wire: [record, giver signature, receiver signature].
 */
export type CarryWire = [unknown[], Uint8Array, Uint8Array];
/** What a giver puts beside the cases it sends: the week it signed for, and per case its signature. */
export type CarryOffer = [string, [string, Uint8Array][]];
export interface Carry {
  k: string; // `${c}|${receiver}`: one per case and receiver, ever
  c: string;
  pet: number;
  giver: string;
  receiver: string;
  week: string;
  w: CarryWire;
}

export const MAX_CARRIES = 3000; // records a phone keeps
export const MAX_PER_CASE = 100; // per case: enough to say how far it went
export const QR_OFFERS = 10; // ~100 B each in a QR exchange
export const QR_CARRIES = 10; // ~280 B each
const CASE_ID = /^(?:[0-9A-HJKMNP-TV-Z]{26}|mm:\d{1,10})$/;
const PK = /^[A-Za-z0-9_-]{43}$/;
const WEEK = /^\d{4}-W\d{2}$/;
const POST = /^https:\/\/(?:www\.)?misionmascota\.org\/mascota\/ficha\/(\d{1,10})(?:[/?#]|$)/;
const MAX_WEEKS = 52;

export const carryTuple = (x: Pick<Carry, 'c' | 'pet' | 'giver' | 'receiver' | 'week'>): unknown[] => ['c', 1, x.c, x.pet, x.giver, x.receiver, x.week];
export const carryKey = (x: Pick<Carry, 'c' | 'receiver'>) => `${x.c}|${x.receiver}`;

/** The site post id of an open lost or found case with a post on misionmascota.org, or null. */
export function sitePetId(c: Pick<PetCase, 'url' | 'kind' | 'st'>): number | null {
  if (c.st !== 'A' || (c.kind !== 'L' && c.kind !== 'F') || !c.url) return null;
  const m = POST.exec(c.url);
  return m ? Number(m[1]) : null;
}

const sigOk = (s: unknown): s is Uint8Array => s instanceof Uint8Array && s.length === 64;

/** A record with both signatures checked, or null if shape, week or either signature is off. */
export async function readCarry(w: unknown, now = Date.now()): Promise<Carry | null> {
  if (!Array.isArray(w) || w.length !== 3 || !Array.isArray(w[0]) || !sigOk(w[1]) || !sigOk(w[2])) return null;
  const t = w[0] as unknown[];
  if (t.length !== 7 || t[0] !== 'c' || t[1] !== 1) return null;
  const [, , c, pet, giver, receiver, week] = t;
  if (typeof c !== 'string' || !CASE_ID.test(c) || typeof pet !== 'number' || !Number.isSafeInteger(pet) || pet <= 0) return null;
  if (typeof giver !== 'string' || typeof receiver !== 'string' || !PK.test(giver) || !PK.test(receiver) || giver === receiver) return null;
  if (typeof week !== 'string' || !WEEK.test(week)) return null;
  const ago = weeksAgo(week, now);
  if (ago < -1 || ago > MAX_WEEKS) return null;
  const msg = cborEncode(t);
  if (!(await verify(giver, own(w[1]), msg)) || !(await verify(receiver, own(w[2]), msg))) return null;
  return { k: carryKey({ c, receiver }), c, pet, giver, receiver, week, w: [t, own(w[1]), own(w[2])] };
}

// ── making ───────────────────────────────────────────────────

/** My half for the site-linked cases I am about to send to `receiver`. Null when there are none. */
export async function makeOffer(cases: PetCase[], receiver: string, now = Date.now(), limit = Infinity): Promise<CarryOffer | null> {
  const { pk } = await identity();
  if (receiver === pk || !PK.test(receiver)) return null;
  const week = isoWeek(now);
  const out: [string, Uint8Array][] = [];
  for (const c of cases) {
    if (out.length >= limit) break;
    const pet = sitePetId(c);
    if (pet === null || c.au === receiver) continue; // the author never "receives" its own case
    out.push([c.id, await sign(cborEncode(carryTuple({ c: c.id, pet, giver: pk, receiver, week })))]);
  }
  return out.length ? [week, out] : null;
}

/**
 * Adds my signature to the giver's offers for cases that just reached this phone for the first time (`fresh`), from
 * the key that proved itself in this sync. Returns the completed records, already kept.
 */
export async function acceptOffer(offer: unknown, fresh: Iterable<string>, giver: string, now = Date.now()): Promise<CarryWire[]> {
  if (!Array.isArray(offer) || offer.length !== 2 || typeof offer[0] !== 'string' || !Array.isArray(offer[1])) return [];
  const week = offer[0];
  if (!WEEK.test(week)) return [];
  const ago = weeksAgo(week, now);
  if (ago < -1 || ago > 1) return []; // signed in this sync: this week, or the last one around Sunday midnight
  const { pk } = await identity();
  if (giver === pk || !PK.test(giver)) return [];
  const isFresh = new Set(fresh);
  const d = await db();
  const made: CarryWire[] = [];
  for (const item of offer[1].slice(0, 2000)) {
    if (!Array.isArray(item) || typeof item[0] !== 'string' || !isFresh.has(item[0]) || !sigOk(item[1])) continue;
    isFresh.delete(item[0]); // once per case
    const c = (await d.get('cases', item[0])) as PetCase | undefined;
    const pet = c ? sitePetId(c) : null;
    if (!c || pet === null || c.au === pk) continue;
    const t = carryTuple({ c: c.id, pet, giver, receiver: pk, week });
    const msg = cborEncode(t);
    if (!(await verify(giver, own(item[1]), msg))) continue;
    made.push([t, own(item[1]), await sign(msg)]);
  }
  if (made.length) await applyCarries(made, now);
  return made;
}

// ── storage ──────────────────────────────────────────────────

export const loadCarryWires = () => kvGet<Record<string, CarryWire>>('carryReceipts', {});

export async function loadCarries(now = Date.now()): Promise<Carry[]> {
  const out: Carry[] = [];
  for (const w of Object.values(await loadCarryWires())) {
    const r = await readCarry(w, now);
    if (r) out.push(r);
  }
  return out;
}

/**
 * Keeps at most MAX_PER_CASE per case and MAX_CARRIES in all. Records naming me (as giver or receiver) or about my own
 * cases go first; then the newest week.
 */
export function capCarries(list: Carry[], me: string, mine: Set<string>): Carry[] {
  const near = (x: Carry) => +(x.giver === me || x.receiver === me || mine.has(x.c));
  const sorted = [...list].sort((a, b) => near(b) - near(a) || b.week.localeCompare(a.week) || a.k.localeCompare(b.k));
  const perCase = new Map<string, number>();
  const out: Carry[] = [];
  for (const x of sorted) {
    const n = perCase.get(x.c) ?? 0;
    if (n >= MAX_PER_CASE || out.length >= MAX_CARRIES) continue;
    perCase.set(x.c, n + 1);
    out.push(x);
  }
  return out;
}

async function save(list: Carry[]) {
  const { pk } = await identity();
  const mine = new Set(((await (await db()).getAll('cases')) as PetCase[]).filter((c) => c.mine).map((c) => c.id));
  await kvSet('carryReceipts', Object.fromEntries(capCarries(list, pk, mine).map((x) => [x.k, x.w])));
  changed();
}

/**
 * Checks and keeps incoming records: only for cases this phone holds, whose post is still the one the record names,
 * and not passed between keys I blocked. The first record per case and receiver stays. Run after the cases of the
 * same message are stored. Returns how many were new.
 */
export async function applyCarries(wires: unknown, now = Date.now()): Promise<number> {
  if (!Array.isArray(wires) || !wires.length) return 0;
  const d = await db();
  const blocked = new Set(await kvGet<string[]>('blocked', []));
  const all = new Map((await loadCarries(now)).map((x) => [x.k, x]));
  let n = 0;
  for (const w of wires.slice(0, 3000)) {
    const x = await readCarry(w, now);
    if (!x || all.has(x.k) || blocked.has(x.giver) || blocked.has(x.receiver)) continue;
    const c = (await d.get('cases', x.c)) as PetCase | undefined;
    if (!c || sitePetId(c) !== x.pet || c.au === x.receiver) continue;
    all.set(x.k, x);
    n++;
  }
  if (n) await save([...all.values()]);
  return n;
}

export const carryBloom = async (): Promise<BloomData> => makeBloom((await loadCarries()).map((x) => x.k));

/** Records the peer lacks on cases it cares about. Missing filter: an older phone that does not understand them. */
export async function carryDelta(cb: BloomData | undefined, relevantCase: (c: PetCase) => boolean, limit = 3000): Promise<CarryWire[]> {
  if (!cb) return [];
  const d = await db();
  const ok = new Map<string, boolean>();
  const out: Carry[] = [];
  for (const x of await loadCarries()) {
    if (bloomHas(cb, x.k)) continue;
    if (!ok.has(x.c)) {
      const c = (await d.get('cases', x.c)) as PetCase | undefined;
      ok.set(x.c, !!c && sitePetId(c) !== null && relevantCase(c));
    }
    if (ok.get(x.c)) out.push(x);
  }
  return out.sort((a, b) => b.week.localeCompare(a.week)).slice(0, limit).map((x) => x.w);
}

/** Records about these cases, for a case file. */
export async function carriesFor(ids: Iterable<string>): Promise<CarryWire[]> {
  const set = new Set(ids);
  return (await loadCarries()).filter((x) => set.has(x.c)).map((x) => x.w);
}

/** Drops records about cases this phone no longer holds. Runs at start. */
export async function gcCarries(ids: Set<string>): Promise<void> {
  const all = await loadCarries();
  const keep = all.filter((x) => ids.has(x.c));
  if (keep.length !== all.length) await save(keep);
}

// ── reading ──────────────────────────────────────────────────

/** Phones a case reached, as far as this phone knows: distinct receivers. */
export const reachOf = (caseId: string, list: Carry[]) => new Set(list.filter((x) => x.c === caseId).map((x) => x.receiver)).size;

/** What I helped move: distinct cases I passed on, and to how many phones in all. */
export function myTally(me: string, list: Carry[]): { cases: number; phones: number } {
  const given = list.filter((x) => x.giver === me);
  return { cases: new Set(given.map((x) => x.c)).size, phones: given.length };
}

// ── reunion credit ───────────────────────────────────────────

const CREDITED = 'carryCredited'; // kv: case ids whose reunion I was already told about

/** Cases I passed on to someone that are now reunited, as far as this phone holds them. */
export function movedAndReunited(me: string, list: Carry[], cases: Pick<PetCase, 'id' | 'st' | 'mine'>[]): string[] {
  const given = new Set(list.filter((x) => x.giver === me).map((x) => x.c));
  return cases.filter((c) => c.st === 'R' && !c.mine && given.has(c.id)).map((c) => c.id);
}

/**
 * Tells me once about each case I helped move that ended reunited: the close already travels to every phone that holds
 * it. A notification when allowed, else a toast through `say`. Returns the ids told about now.
 */
let crediting: Promise<string[]> = Promise.resolve([]);
export function creditReunions(me: string, list: Carry[], cases: PetCase[], say: (text: string, id: string) => void): Promise<string[]> {
  crediting = crediting.catch(() => []).then(() => credit(me, list, cases, say)); // one at a time: reloads come in bursts
  return crediting;
}

async function credit(me: string, list: Carry[], cases: PetCase[], say: (text: string, id: string) => void): Promise<string[]> {
  const done = new Set(await kvGet<string[]>(CREDITED, []));
  const fresh = movedAndReunited(me, list, cases).filter((id) => !done.has(id));
  if (!fresh.length) return [];
  await kvSet(CREDITED, [...done, ...fresh].slice(-2000));
  const byId = new Map(cases.map((c) => [c.id, c]));
  const reg = typeof Notification !== 'undefined' && Notification.permission === 'granted' ? await navigator.serviceWorker?.getRegistration() : undefined;
  for (const id of fresh.slice(0, 3)) {
    const name = byId.get(id)?.name?.trim();
    const text = `${name || 'Un caso'} que ayudaste a mover volvió a casa. ¡Gracias por pasarlo!`;
    if (reg) await reg.showNotification('Reencuentro', { body: text, icon: './icons/icon-192.png', tag: `credit|${id}`, data: { url: `./#/caso/${encodeURIComponent(id)}` } });
    else say(text, id);
  }
  return fresh;
}
