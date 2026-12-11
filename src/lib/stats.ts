/**
 * Usage statistics for misionmascota.org (docs/stats.md): one small report per local day, so the organization can see
 * how many phones use the app, how they meet, and how many cases move between phones, how fast and where.
 *
 * - A random stats ID (kv `stats:id`), never the phone key, never in backups: the site cannot join a report with
 *   carries, attestations, sightings or publishes.
 * - Location only from what the phone already knows (zone in Ajustes, my open cases, the cases I hold), coarsened to
 *   a province and a geohash-4 cell. No location prompt.
 * - Case IDs leave the phone hashed with the site's yearly salt, cut to 8 bytes.
 * - Counters add up in kv `stats:day`; the first run on a later day closes it into kv `stats:queue` (≤30 days), sent
 *   when online and the site's config says `stats: true`, at most once an hour.
 * - Off (`settings.stats`): nothing is counted or sent, and the ID, counters and queue are forgotten.
 *
 * No request is made before the one-time notice was shown (kv `stats:told`: the intro line or the Home card).
 */
import { db, kvGet as kvRaw, kvSet } from './db';
import { fromB64url, toB64url } from './bytes';
import { today } from './geo';
import { MM_API } from './mm';
import { siteConfig } from './publish';
import { loadMyAtt } from './attest';
import { loadContacts } from './contacts';
import { isoWeek, loadMine } from './receipts';
import { VERSION } from './version';
import type { Settings } from './settings';
import type { Kind, PetCase, Source } from './types';

export const MAX_QUEUE = 30; // days kept while offline (StoreAppStatsRequest::MAX_REPORTS)
export const MAX_CASES = 3000; // per list (StoreAppStatsRequest::MAX_CASES)
const EVERY = 60 * 60_000;

const ID = 'stats:id';
const DAY_KEY = 'stats:day';
const QUEUE = 'stats:queue';
const LAST = 'stats:last'; // the last report the site took, as sent (for "Ver qué se envía")
const WEEK = 'stats:week'; // ISO week of the last full held set
const TOLD = 'stats:told';
export const REACH_KEY = 'stats:reach'; // reach.ts: how many phones hold my cases, as the site last answered

/** kv read where a stored null (left by turning the switch off) counts as missing. */
const kvGet = async <T>(key: string, fallback: T): Promise<T> => (await kvRaw<T | null>(key, fallback)) ?? fallback;

export type How = 'qr' | 'rtc' | 'file' | 'link' | 'import' | 'me';
type KindCount = Partial<Record<Kind, number>>;

/** What adds up through one local day. Case IDs are kept raw here; they are hashed only on the way out. */
export interface Day {
  d: string;
  sync: { qr: number; rtc: number; file: number; link: number };
  peers: string[]; // keys that proved themselves today: local only, only their number leaves
  sent: number;
  created: KindCount;
  reunited: number;
  closed: number;
  imported: number;
  votes: number;
  knocksOut: number;
  knocksIn: number;
  matches: number;
  a: [string, Source, Kind, How][]; // first arrivals
}

export interface Geo {
  p: string | null;
  c: string | null;
  s: 'zone' | 'own' | 'derived';
}

/** A closed day: counters plus a picture of the phone at closing time. Raw IDs until sent. */
export interface Closed {
  d: string;
  v: string;
  g?: Geo;
  u: { open: 1; pwa: 0 | 1; os: string; notif: string };
  n: { sync: Day['sync']; peers: number; contacts: number; att: 0 | 1; met: 0 | 1; pub: 0 | 1 };
  c: { held: Partial<Record<Source, KindCount>>; created: KindCount; received: number; sent: number; reunited: number; closed: number; imported: number };
  e: { votes: number; knocksOut: number; knocksIn: number; followed: number; volunteer: 0 | 1; family: number; keeper: number; matches: number };
  a: [string, Source, Kind, How][];
  w?: [string, Source, Kind][];
}

/** A closed day as sent: the same shape, case IDs replaced by their hashes. */
export type Wire = Closed;

export const blankDay = (d: string): Day => ({
  d, sync: { qr: 0, rtc: 0, file: 0, link: 0 }, peers: [], sent: 0, created: {}, reunited: 0, closed: 0, imported: 0,
  votes: 0, knocksOut: 0, knocksIn: 0, matches: 0, a: [],
});

// ── switch ───────────────────────────────────────────────────

let on = false;

/** Set from the settings at start-up and whenever the switch changes. Off forgets everything. */
export async function setStatsOn(value: boolean): Promise<void> {
  on = value;
  if (!value) for (const k of [ID, DAY_KEY, QUEUE, LAST, WEEK, REACH_KEY]) await kvSet(k, null);
}

/** Whether stats are on (the switch in Ajustes), as last set. */
export const statsOn = () => on;

export const wasTold = () => kvGet<boolean>(TOLD, false);
export const markTold = () => kvSet(TOLD, true);

// ── counting ─────────────────────────────────────────────────

let chain: Promise<unknown> = Promise.resolve();

/** Changes today's counters, one change at a time so none is lost. Closes past days first. */
function change(fn: (d: Day) => void, now = Date.now()): Promise<void> {
  if (!on) return Promise.resolve();
  const run = chain.then(async () => {
    const d = await rollDay(now);
    fn(d);
    await kvSet(DAY_KEY, d);
  });
  chain = run.catch((e) => console.warn('stats failed', e));
  return chain as Promise<void>;
}

/** Today's record, after closing an older one into the queue. */
async function rollDay(now: number): Promise<Day> {
  const day = today(new Date(now));
  const cur = await kvGet<Day | null>(DAY_KEY, null);
  if (cur && cur.d === day) return cur;
  if (cur && cur.d < day) await enqueue(await closeDay(cur, now));
  return blankDay(day);
}

const howOf = (via: string): How => (via === 'QR' ? 'qr' : via === 'conexión directa' ? 'rtc' : via === 'archivo' ? 'file' : 'link');

/** The app ran today: makes the day exist, so an open with nothing else still counts. */
export const countOpen = (now = Date.now()) => change(() => {}, now);

/** A sync or file finished: by transport, cases sent, and the peer's key when it proved itself. */
export const countSync = (via: string, sent: number, peer: string | null) =>
  change((d) => {
    d.sync[howOf(via) as keyof Day['sync']]++;
    d.sent += sent;
    if (peer && !d.peers.includes(peer)) d.peers.push(peer);
  });

/** Cases that reached this phone for the first time. */
export const countArrivals = (cases: Pick<PetCase, 'id' | 'src' | 'kind'>[], how: How | string) =>
  change((d) => {
    const h: How = ['qr', 'rtc', 'file', 'link', 'import', 'me'].includes(how) ? (how as How) : howOf(how);
    const have = new Set(d.a.map((x) => x[0]));
    for (const c of cases) {
      if (have.has(c.id) || d.a.length >= MAX_CASES) continue;
      d.a.push([c.id, c.src, c.kind, h]);
      if (h === 'import') d.imported++;
    }
  });

/** Arrivals named by ID (provenance sessions): kinds and sources read from the stored cases. */
export async function countArrivalIds(ids: string[], via: string): Promise<void> {
  if (!on || !ids.length) return;
  const d = await db();
  const found = (await Promise.all(ids.map((id) => d.get('cases', id)))).filter((c): c is PetCase => !!c);
  await countArrivals(found, via);
}

export const countCreated = (c: Pick<PetCase, 'id' | 'src' | 'kind'>) =>
  change((d) => {
    d.created[c.kind] = (d.created[c.kind] ?? 0) + 1;
    if (!d.a.some((x) => x[0] === c.id)) d.a.push([c.id, c.src, c.kind, 'me']);
  });
export const countClosed = (st: string) => change((d) => (st === 'R' ? d.reunited++ : d.closed++));
export const countVote = () => change((d) => d.votes++);
export const countKnockOut = () => change((d) => d.knocksOut++);
export const countKnocksIn = (n: number) => (n ? change((d) => (d.knocksIn += n)) : Promise.resolve());
export const countMatches = (n: number) => (n ? change((d) => (d.matches += n)) : Promise.resolve());

// ── closing a day ────────────────────────────────────────────

const B32 = '0123456789bcdefghjkmnpqrstuvwxyz';

/** Geohash of a point, `len` characters (4 ≈ 20 × 40 km). */
export function geohash(lat: number, lng: number, len = 4): string {
  let [la0, la1, lo0, lo1] = [-90, 90, -180, 180];
  let out = '';
  let bit = 0;
  let ch = 0;
  let even = true;
  while (out.length < len) {
    if (even) {
      const m = (lo0 + lo1) / 2;
      if (lng >= m) (ch = (ch << 1) | 1), (lo0 = m);
      else (ch <<= 1), (lo1 = m);
    } else {
      const m = (la0 + la1) / 2;
      if (lat >= m) (ch = (ch << 1) | 1), (la0 = m);
      else (ch <<= 1), (la1 = m);
    }
    even = !even;
    if (++bit === 5) (out += B32[ch]), (bit = 0), (ch = 0);
  }
  return out;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const mode = (xs: string[]) => {
  const n = new Map<string, number>();
  for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};

function fromCases(cs: PetCase[], s: Geo['s']): Geo | null {
  const pts = cs.filter((c) => c.lat != null && c.lng != null);
  const p = mode(cs.map((c) => c.state).filter((x): x is string => !!x));
  if (!pts.length && !p) return null;
  return { p, c: pts.length ? geohash(median(pts.map((c) => c.lat!)), median(pts.map((c) => c.lng!))) : null, s };
}

/** Where this phone is, roughly, from what it already knows: the zone, else my open cases, else the cases it holds. */
export function locate(area: Settings['area'], cases: PetCase[]): Geo | null {
  if (area.mode === 'radius' && area.lat != null && area.lng != null) return { p: area.state ?? null, c: geohash(area.lat, area.lng), s: 'zone' };
  if (area.mode === 'province' && area.state) return { p: area.state, c: null, s: 'zone' };
  const active = cases.filter((c) => c.st === 'A');
  return fromCases(active.filter((c) => c.mine), 'own') ?? fromCases(active.filter((c) => !c.mine), 'derived');
}

/** Platform family from the user agent: nothing finer. */
export function osOf(ua: string): string {
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && /mobile/i.test(ua))) return 'ios';
  if (/windows|macintosh|linux|cros/i.test(ua)) return 'desktop';
  return 'other';
}

const isPwa = (): 0 | 1 =>
  globalThis.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone ? 1 : 0;

/** What the phone looks like now, for a day being closed. */
export interface Snapshot {
  cases: PetCase[];
  area: Settings['area'];
  volunteer: boolean;
  contacts: number;
  att: boolean;
  met: boolean;
  full: boolean; // include the full held set (first report of the week)
  ua: string;
  pwa: 0 | 1;
  notif: string;
}

export function buildReport(day: Day, s: Snapshot): Closed {
  const active = s.cases.filter((c) => c.st === 'A');
  const held: Closed['c']['held'] = {};
  for (const c of active) {
    const by = (held[c.src] ??= {});
    by[c.kind] = (by[c.kind] ?? 0) + 1;
  }
  const mine = active.filter((c) => c.mine);
  const g = locate(s.area, s.cases);
  const out: Closed = {
    d: day.d,
    v: VERSION,
    ...(g ? { g } : {}),
    u: { open: 1, pwa: s.pwa, os: osOf(s.ua), notif: s.notif },
    n: { sync: day.sync, peers: day.peers.length, contacts: s.contacts, att: s.att ? 1 : 0, met: s.met ? 1 : 0, pub: s.cases.some((c) => c.mine && c.url) ? 1 : 0 },
    c: { held, created: day.created, received: day.a.filter((x) => x[3] !== 'me').length, sent: day.sent, reunited: day.reunited, closed: day.closed, imported: day.imported },
    e: {
      votes: day.votes, knocksOut: day.knocksOut, knocksIn: day.knocksIn,
      followed: s.cases.filter((c) => c.watch).length, volunteer: s.volunteer ? 1 : 0,
      family: mine.filter((c) => c.kind === 'L').length, keeper: mine.filter((c) => c.kind === 'F').length, matches: day.matches,
    },
    a: day.a.slice(0, MAX_CASES),
  };
  if (s.full) out.w = [...active].sort((a, b) => b.rx - a.rx).slice(0, MAX_CASES).map((c) => [c.id, c.src, c.kind]);
  return out;
}

let settingsOf: () => Pick<Settings, 'area' | 'volunteer'> = () => ({ area: { mode: 'all', r: 50 }, volunteer: false });
/** The app hands over its live settings once at start-up. */
export const useSettings = (fn: typeof settingsOf) => void (settingsOf = fn);

async function closeDay(day: Day, now: number): Promise<Closed> {
  const s = settingsOf();
  const att = await loadMyAtt();
  const week = isoWeek(now);
  const full = (await kvGet<string | null>(WEEK, null)) !== week;
  const report = buildReport(day, {
    cases: (await (await db()).getAll('cases')) as PetCase[],
    area: s.area,
    volunteer: s.volunteer,
    contacts: Object.keys(await loadContacts()).length,
    att: !!att && att.until > now,
    met: Object.keys(await loadMine()).length >= 2,
    full,
    ua: navigator.userAgent,
    pwa: isPwa(),
    notif: typeof Notification === 'undefined' ? 'none' : Notification.permission,
  });
  if (full) await kvSet(WEEK, week);
  return report;
}

async function enqueue(r: Closed): Promise<void> {
  const q = await kvGet<Closed[]>(QUEUE, []);
  q.push(r);
  await kvSet(QUEUE, q.slice(-MAX_QUEUE));
}

// ── sending ──────────────────────────────────────────────────

/** First 8 bytes of SHA-256(salt ‖ case ID), base64url. */
export async function hashId(salt: Uint8Array, id: string): Promise<string> {
  const idb = new TextEncoder().encode(id);
  const buf = new Uint8Array(salt.length + idb.length);
  buf.set(salt);
  buf.set(idb, salt.length);
  return toB64url(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)).slice(0, 8));
}

/** A closed day as it leaves the phone: case IDs hashed. */
export async function toWire(r: Closed, salt: Uint8Array): Promise<Wire> {
  const a = await Promise.all(r.a.map(async ([id, src, k, how]) => [await hashId(salt, id), src, k, how] as [string, Source, Kind, How]));
  const w = r.w && (await Promise.all(r.w.map(async ([id, src, k]) => [await hashId(salt, id), src, k] as [string, Source, Kind])));
  return { ...r, a, ...(w ? { w } : {}) };
}

async function statsId(): Promise<string> {
  let id = await kvGet<string | null>(ID, null);
  if (!id) {
    id = toB64url(crypto.getRandomValues(new Uint8Array(16)));
    await kvSet(ID, id);
  }
  return id;
}

/** The queued days, ready to show ("Ver qué se envía"): the next ones out and the last one the site took. */
export async function preview(): Promise<{ queued: Closed[]; today: Day | null; last: Wire | null }> {
  return { queued: await kvGet<Closed[]>(QUEUE, []), today: await kvGet<Day | null>(DAY_KEY, null), last: await kvGet<Wire | null>(LAST, null) };
}

/** Sends the queue. Returns how many days the site took (or refused for good). */
export async function pushStats(now = Date.now()): Promise<number> {
  if (!on || !(await wasTold())) return 0;
  await change(() => {}, now); // closes yesterday if the app stayed open past midnight
  await chain;
  const queue = await kvGet<Closed[]>(QUEUE, []);
  if (!queue.length) return 0;
  const cfg = await siteConfig();
  if (!cfg?.stats || !cfg.stats_salt?.s) return 0;
  const salt = fromB64url(cfg.stats_salt.s);
  const reports = await Promise.all(queue.map((r) => toWire(r, salt)));
  const res = await fetch(`${MM_API}/app-stats/reports`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: await statsId(), salt: cfg.stats_salt.id, reports }),
  });
  if (!res.ok) throw new Error(`stats: HTTP ${res.status}`);
  const done = new Set(((await res.json()) as { done?: string[] }).done ?? []);
  if (!on) return 0; // turned off meanwhile: nothing to keep
  await kvSet(QUEUE, (await kvGet<Closed[]>(QUEUE, [])).filter((r) => !done.has(r.d)));
  const last = reports.filter((r) => done.has(r.d)).at(-1);
  if (last) await kvSet(LAST, last);
  return done.size;
}

let running: Promise<number> | null = null;
let lastRun = 0;

/** At most once an hour unless forced; never two at once; errors are logged and retried next time. */
export function syncStats(force = false): Promise<number> {
  if (running) return running;
  if (!on || (!force && Date.now() - lastRun < EVERY)) return Promise.resolve(0);
  running = (async () => {
    try {
      if (!navigator.onLine) return 0;
      lastRun = Date.now();
      return await pushStats();
    } catch (e) {
      console.warn('stats send failed', e);
      return 0;
    } finally {
      running = null;
    }
  })();
  return running;
}
