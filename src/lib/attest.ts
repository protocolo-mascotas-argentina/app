import { db, kvGet, kvSet } from './db';
import { fromB64url, toB64url } from './bytes';
import { identity, sign, verify } from './identity';
import { MODERATION_ROOT } from './config';
import { MM_API } from './mm';
import { checkCert, tombIndex } from './moderation';
import { signedMessage } from './publish';

/**
 * Site attestations (docs/trust.md, phase 5): misionmascota.org signs how many cases a key published there after the
 * e-mail code, and how many ended reunited. Signed by the moderation operational key under the root's certificate
 * (moderation.ts), with a prefix of its own (App\Services\MobileApp\AppModerationKey::attestationMessage):
 *   ATTEST_PREFIX, key, verified, reunited, member ("" until phase 6), issued ms, until ms, operational key
 * The holder fetches its own with a signed request and carries it beside its cases, QR included; carriers keep the
 * newest one per author whose cases they hold. A key removed by moderation loses it.
 */
export const ATTEST_PREFIX = 'mm-attest/1';
export interface Att {
  pk: string;
  verified: number;
  reunited: number;
  member: string;
  t: number;
  until: number;
  op: string;
  sig: string;
  cert: { from: number; until: number; sig: string };
}

export const MAX_ATTS = 2000;
export const REFRESH = 7 * 86_400_000; // my own: fetched again after a week, or right after a publication changes
const TRY_EVERY = 86_400_000;
const PK = /^[A-Za-z0-9_-]{43}$/;
const SIG = /^[A-Za-z0-9_-]{86}$/;
const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n < 1e6;
const int = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;

export const attMessage = (a: Omit<Att, 'sig' | 'cert'>) =>
  [ATTEST_PREFIX, a.pk, String(a.verified), String(a.reunited), a.member, String(a.t), String(a.until), a.op].join('\n');

/** An attestation, or null if shape, time, certificate or signature is off. */
export async function checkAtt(w: unknown, now = Date.now(), root = MODERATION_ROOT): Promise<Att | null> {
  if (!root || !w || typeof w !== 'object') return null;
  const x = w as Record<string, unknown>;
  const { pk, verified, reunited, member, t, until, op, sig } = x;
  if (typeof pk !== 'string' || !PK.test(pk) || !count(verified) || !count(reunited) || reunited > verified) return null;
  if (member !== '' || !int(t) || !int(until) || until <= now || t > now + 86_400_000) return null; // member: phase 6
  if (typeof op !== 'string' || !PK.test(op) || typeof sig !== 'string' || !SIG.test(sig)) return null;
  const c = x.cert as Record<string, unknown> | undefined;
  if (!(await checkCert(op, c, t, root))) return null;
  const a = { pk, verified, reunited, member, t, until, op };
  if (!(await verify(op, fromB64url(sig), new TextEncoder().encode(attMessage(a))))) return null;
  return { ...a, sig, cert: { from: c!.from as number, until: c!.until as number, sig: c!.sig as string } };
}

// ── mine ─────────────────────────────────────────────────────

export const loadMyAtt = () => kvGet<Att | null>('myAtt', null);

/**
 * Fetches the site's attestation about my key: at most once a day, when mine is missing or a week old, or `force`
 * (a publication was just verified or closed). The site answers 404 when it has nothing to vouch for.
 */
export async function fetchMyAtt(force = false, now = Date.now()): Promise<Att | null> {
  const mine = await loadMyAtt();
  if (!MODERATION_ROOT || !navigator.onLine) return mine;
  if (!force && ((mine && now - mine.t < REFRESH) || now - (await kvGet<number>('attAt', 0)) < TRY_EVERY)) return mine;
  await kvSet('attAt', now);
  const { pk } = await identity();
  const t = Date.now();
  const sig = toB64url(await sign(new TextEncoder().encode(signedMessage('attest', pk, t, []))));
  try {
    const res = await fetch(`${MM_API}/app-trust/attestation`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ au: pk, t, sig }),
    });
    if (res.status === 404) {
      await kvSet('myAtt', null);
      return null;
    }
    if (!res.ok) return mine;
    const a = await checkAtt((await res.json()).attestation, Date.now());
    if (a && a.pk === pk) await kvSet('myAtt', a);
    return a ?? mine;
  } catch {
    return mine; // offline: next time
  }
}

// ── others' (carried) ────────────────────────────────────────

export const loadAtts = () => kvGet<Record<string, Att>>('atts', {});

/**
 * Keeps the attestations of authors whose cases this phone holds, the newest per author. Run after the cases of the
 * same message or file are stored.
 */
export async function applyAtts(list: unknown, me: string, now = Date.now()): Promise<number> {
  if (!Array.isArray(list) || !list.length) return 0;
  const d = await db();
  const all = await loadAtts();
  let n = 0;
  for (const w of list.slice(0, 500)) {
    const a = await checkAtt(w, now);
    if (!a || a.pk === me || (all[a.pk] && all[a.pk].t >= a.t)) continue;
    if (!(await d.getKeyFromIndex('cases', 'au', a.pk))) continue;
    all[a.pk] = a;
    n++;
  }
  if (n) {
    const live = Object.entries(all).filter(([, a]) => a.until > now).sort((x, y) => y[1].t - x[1].t).slice(0, MAX_ATTS);
    await kvSet('atts', Object.fromEntries(live));
  }
  return n;
}

/** Drops attestations of authors whose cases are all gone, and expired ones. Runs at start. */
export async function gcAtts(authors: Set<string>, now = Date.now()): Promise<void> {
  const all = await loadAtts();
  const keep = Object.fromEntries(Object.entries(all).filter(([pk, a]) => authors.has(pk) && a.until > now));
  if (Object.keys(keep).length !== Object.keys(all).length) await kvSet('atts', keep);
}

/** Attestations to send beside these authors' cases: mine for mine, the kept one for others. Still valid only. */
export async function attsFor(authors: Iterable<string>, now = Date.now()): Promise<Att[]> {
  const { pk } = await identity();
  const [mine, kept] = await Promise.all([loadMyAtt(), loadAtts()]);
  const out: Att[] = [];
  for (const au of new Set(authors)) {
    const a = au === pk ? mine : kept[au];
    if (a && a.until > now) out.push(a);
  }
  return out;
}

/** The valid attestation about a key on this phone, unless moderation removed the key since. */
export async function attOf(pk: string, me: string, now = Date.now()): Promise<Att | null> {
  const a = pk === me ? await loadMyAtt() : (await loadAtts())[pk];
  if (!a || a.until <= now || (await tombIndex()).authors.has(pk)) return null;
  return a;
}
