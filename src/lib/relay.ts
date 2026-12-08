/**
 * Optional: knocks also travel through misionmascota.org, for a finder and an owner whose phones never share a sync.
 * Off unless the person turns it on in Ajustes, and only while the site says it carries knocks (config `relay`).
 * Without it, nothing changes: knocks keep travelling phone to phone.
 *
 * The site sees what any phone carrying the case sees: case id, sender key, time and, for a reply, the recipient's key.
 * The note and contact stay in the box sealed to the recipient. What comes back is checked like a knock from a peer
 * (applyKnocks), so the site cannot forge or change one. The site's half is App\Services\MobileApp\KnockRelay.
 */
import { changed, db, kvGet, kvSet } from './db';
import { identity, sign } from './identity';
import { fromB64url, toB64url } from './bytes';
import { cborDecode, cborEncode } from './codec';
import { MM_API } from './mm';
import { signedMessage, siteConfig } from './publish';
import { applyKnocks, knockTuple, notifyKnocks, KNOCK_TTL, type Knock } from './knocks';

const PUSH_BATCH = 20; // StoreRelayKnocksRequest::MAX_PER_REQUEST
const PULL_CASES = 50; // PullRelayKnocksRequest::MAX_CASES
const PULL_PAGES = 5;
const CURSOR = 'relay:after';

export interface RelayWire {
  t: string; // CBOR of the signed tuple, base64url
  s: string; // signature, base64url
}

export interface RelayResult {
  sent: number;
  got: number; // new knocks addressed to me
}

/** The tuple as the sender signed it, ready for the site. */
export const toRelayWire = (x: Knock): RelayWire => ({ t: toB64url(cborEncode(knockTuple(x))), s: toB64url(x.sig) });

/** Back into the wire shape phones swap; applyKnocks checks it. Null if it is not even CBOR. */
export function fromRelayWire(w: RelayWire): unknown {
  try {
    return [cborDecode(fromB64url(w.t)), fromB64url(w.s)];
  } catch {
    return null;
  }
}

/** True when this phone opted in and the site carries knocks now. */
export async function relayOn(wanted: boolean): Promise<boolean> {
  return wanted && navigator.onLine && !!(await siteConfig())?.relay;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${MM_API}/app-relay/${path}`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`relay ${path}: HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

/** Hands my knocks and replies the site has not taken yet. */
export async function pushKnocks(now = Date.now()): Promise<number> {
  const d = await db();
  const open = new Set((await d.getAll('cases')).filter((c) => c.st === 'A' && c.exp > now).map((c) => c.id));
  const todo = (await d.getAllFromIndex('knocks', 'au', (await identity()).pk)).filter((x) => x.mine && !x.up && now - x.t < KNOCK_TTL && open.has(x.c));
  let sent = 0;
  for (let i = 0; i < todo.length; i += PUSH_BATCH) {
    const batch = todo.slice(i, i + PUSH_BATCH);
    const { stored } = await post<{ stored: string[]; rejected: number }>('knocks', { knocks: batch.map(toRelayWire) });
    const took = new Set(stored);
    const tx = d.transaction('knocks', 'readwrite');
    for (const x of batch) {
      // Refused ones are marked too: the site would refuse them again. They still travel phone to phone.
      const cur = await tx.store.get(x.k);
      if (cur) await tx.store.put({ ...cur, up: 1 });
      if (took.has(toB64url(x.sig))) sent++;
    }
    await tx.done;
  }
  if (todo.length) changed();
  return sent;
}

/** Fetches replies to me and knocks on my open cases, from where the last fetch stopped. */
export async function pullKnocks(now = Date.now()): Promise<number> {
  const me = await identity();
  const mine = (await (await db()).getAllFromIndex('cases', 'mine', 1))
    .filter((c) => c.au === me.pk && c.st === 'A' && c.exp > now)
    .sort((a, b) => b.t - a.t)
    .slice(0, PULL_CASES)
    .map((c) => c.id);
  let after = await kvGet<number>(CURSOR, 0);
  let got = 0;
  for (let page = 0; page < PULL_PAGES; page++) {
    const t = Date.now();
    const sig = toB64url(await sign(new TextEncoder().encode(signedMessage('relay-pull', me.pk, t, [String(after), mine.join(',')]))));
    const res = await post<{ knocks: RelayWire[]; next: number; more: boolean }>('knocks/pull', { au: me.pk, t, sig, after, cases: mine });
    const r = await applyKnocks(res.knocks.map(fromRelayWire), me.pk);
    void notifyKnocks(r.fresh);
    got += r.fresh.length;
    after = res.next;
    await kvSet(CURSOR, after);
    if (!res.more) break;
  }
  return got;
}

let running: Promise<RelayResult> | null = null;
let lastRun = 0;

/**
 * Push, then pull. At most once a minute unless forced (just after sending a knock); never two at once.
 * Errors are logged and retried on the next occasion: the relay is never in the way.
 */
export function syncRelay(wanted: boolean, force = false): Promise<RelayResult> {
  const none = { sent: 0, got: 0 };
  if (running) return running;
  if (!force && Date.now() - lastRun < 60_000) return Promise.resolve(none);
  running = (async () => {
    try {
      if (!(await relayOn(wanted))) return none;
      lastRun = Date.now();
      const sent = await pushKnocks();
      return { sent, got: await pullKnocks() };
    } catch (e) {
      console.warn('relay failed', e);
      return none;
    } finally {
      running = null;
    }
  })();
  return running;
}
