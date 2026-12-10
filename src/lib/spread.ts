/**
 * Hands carry receipts (carries.ts) to misionmascota.org, where new carriers light network velitas (docs/spread.md,
 * phase B). Two paths in one: the family's phone always sends the receipts about its own cases; with "Constancias de la
 * red" on in Ajustes (on by default), a phone also sends every receipt it holds, others' included. Beside them go the
 * meeting receipts that let a receiver count: the ones about me, and the bundles this phone keeps of those receivers.
 *
 * What the site sees: which key passed which case to which key, and in what week; who met whom, from the meeting
 * receipts. Every record carries its own signatures, so the request carries no key. Only while the site says it takes
 * them (config `carries`). The site's half is App\Services\MobileApp\CarryReceipts.
 */
import { db, kvGet, kvSet } from './db';
import { toB64url } from './bytes';
import { cborEncode } from './codec';
import { MM_API } from './mm';
import { siteConfig } from './publish';
import { loadCarries, type Carry } from './carries';
import { loadBundles, loadMine, type ReceiptWire } from './receipts';
import type { PetCase } from './types';

export const MAX_CARRIES = 200; // StoreAppCarriesRequest::MAX_CARRIES
export const MAX_MEETINGS = 200; // StoreAppCarriesRequest::MAX_MEETINGS
const SENT = 'spread:sent'; // kv: carry keys the site holds (or refused for good)
const MET = 'spread:met'; // kv: meeting receipts sent, `${signer}|${subject}|${week}`
const KEEP_SENT = 5000;
const EVERY = 60 * 60_000; // at most once an hour, unless forced

export interface SpreadWire {
  t: string;
  g: string;
  r: string;
}
export interface MeetingWire {
  t: string;
  s: string;
}

export const toSpreadWire = (x: Carry): SpreadWire => ({ t: toB64url(cborEncode(x.w[0])), g: toB64url(x.w[1]), r: toB64url(x.w[2]) });
const toMeetingWire = (w: ReceiptWire): MeetingWire => ({ t: toB64url(cborEncode(w[0])), s: toB64url(w[1]) });
const meetKey = (w: ReceiptWire) => `${w[0][2]}|${w[0][3]}|${w[0][4]}`;

/**
 * What to send now: receipts the site does not hold yet (all of them, or with `all` off only about my own cases), and
 * meeting receipts not sent yet about me or about those receivers.
 */
export async function pending(all: boolean, me: string): Promise<{ carries: Carry[]; meetings: ReceiptWire[] }> {
  const sent = new Set(await kvGet<string[]>(SENT, []));
  const mine = new Set(((await (await db()).getAll('cases')) as PetCase[]).filter((c) => c.mine && c.au === me).map((c) => c.id));
  const carries = (await loadCarries()).filter((x) => !sent.has(x.k) && (all || mine.has(x.c)));
  const met = new Set(await kvGet<string[]>(MET, []));
  const bundles = await loadBundles();
  const meetings: ReceiptWire[] = [];
  const add = (w: ReceiptWire) => {
    if (!met.has(meetKey(w)) && meetings.length < MAX_MEETINGS) {
      met.add(meetKey(w));
      meetings.push(w);
    }
  };
  for (const w of Object.values(await loadMine())) add(w);
  for (const r of new Set(carries.map((x) => x.receiver))) for (const w of bundles[r]?.r ?? []) add(w);
  return { carries, meetings };
}

async function post(body: { carries: SpreadWire[]; meetings: MeetingWire[] }): Promise<{ done: string[]; rejected: number; lit: number }> {
  const res = await fetch(`${MM_API}/app-spread/carries`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`spread: HTTP ${res.status}`);
  return res.json();
}

/**
 * Sends what is pending. Refused receipts are marked as sent too: the site would refuse them again; they still travel
 * phone to phone. Returns how many network velitas the site lit.
 */
export async function pushCarries(all: boolean, me: string): Promise<number> {
  const { carries, meetings } = await pending(all, me);
  if (!carries.length && !meetings.length) return 0;
  const sent = await kvGet<string[]>(SENT, []);
  const met = await kvGet<string[]>(MET, []);
  let lit = 0;
  let first = true;
  for (let i = 0; first || i < carries.length; i += MAX_CARRIES) {
    const batch = carries.slice(i, i + MAX_CARRIES);
    const res = await post({ carries: batch.map(toSpreadWire), meetings: first ? meetings.map(toMeetingWire) : [] });
    lit += res.lit;
    sent.push(...batch.map((x) => x.k));
    if (first) met.push(...meetings.map(meetKey));
    await kvSet(SENT, sent.slice(-KEEP_SENT));
    await kvSet(MET, met.slice(-KEEP_SENT));
    first = false;
  }
  return lit;
}

// ── what the network did on the wall ─────────────────────────

export const MAX_STATUS = 100; // AppSpreadController::MAX_STATUS
const WALL = 'spread:wall'; // kv: per site post id I passed on, what the network did for it

/** Per site post id: network velitas burning, and when the network last moved it up the wall (ms), if ever. */
export type Wall = Record<string, { lit: number; up: number | null }>;
export const loadWall = () => kvGet<Wall>(WALL, {});

/** Posts of the cases I passed on, newest first: what the site answers about is public on their pages already. */
export async function myPets(me: string): Promise<number[]> {
  const given = (await loadCarries()).filter((x) => x.giver === me).sort((a, b) => b.week.localeCompare(a.week));
  return [...new Set(given.map((x) => x.pet))].slice(0, MAX_STATUS);
}

/** Asks the site what the network did for the posts I passed on, and keeps the answer. No key travels. */
export async function pullWall(me: string): Promise<Wall> {
  const pets = await myPets(me);
  if (!pets.length) return {};
  const res = await fetch(`${MM_API}/app-spread/status`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ pets }),
  });
  if (!res.ok) throw new Error(`spread status: HTTP ${res.status}`);
  const body = (await res.json()) as { pets: Record<string, { lit: number; bumped_at: string | null }> };
  const wall: Wall = {};
  for (const [id, x] of Object.entries(body.pets ?? {})) {
    const up = x?.bumped_at ? Date.parse(x.bumped_at) : NaN;
    wall[id] = { lit: Number.isSafeInteger(x?.lit) ? x.lit : 0, up: Number.isFinite(up) ? up : null };
  }
  await kvSet(WALL, wall);
  return wall;
}

/** How many of the posts I passed on the network ever moved up the wall. */
export const wentUp = (wall: Wall) => Object.values(wall).filter((x) => x.up !== null).length;

let running: Promise<number> | null = null;
let lastRun = 0;

/** At most once an hour unless forced; never two at once; errors are logged and retried next time. */
export function syncSpread(all: boolean, me: string, force = false): Promise<number> {
  if (running) return running;
  if (!force && Date.now() - lastRun < EVERY) return Promise.resolve(0);
  running = (async () => {
    try {
      if (!navigator.onLine || !(await siteConfig())?.carries) return 0;
      lastRun = Date.now();
      const lit = await pushCarries(all, me);
      await pullWall(me).catch((e) => console.warn('spread status failed', e));
      return lit;
    } catch (e) {
      console.warn('spread failed', e);
      return 0;
    } finally {
      running = null;
    }
  })();
  return running;
}
