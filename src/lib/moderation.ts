import { changed, db, deleteCase, getBlob, kvGet, kvSet } from './db';
import { bloomHas, makeBloom, type BloomData } from './bloom';
import { fromB64url, toB64url, toHex } from './bytes';
import { identity, sign, verify } from './identity';
import { MODERATION_ROOT } from './config';
import { MM_API } from './mm';
import { caseDocument, isWebp, sha256Hex, signedMessage } from './publish';
import { MM_AUTHOR } from './wire';
import type { PetCase } from './types';

/**
 * Moderation (docs/trust.md, phase 3). misionmascota.org staff can remove a case, every case showing a photo, or
 * everything a key signed, from every phone. A removal ("tombstone") is signed by the site's operational key, whose
 * certificate the root key below signed offline. Phones fetch them online and pass them to each other in every sync,
 * so offline phones learn too; they delete what a tombstone names (never my own cases, which just stop travelling) and
 * refuse it from then on. Never lifted.
 *
 * Both messages are lines joined by "\n", the same text the site signs (App\Services\MobileApp\AppModerationKey):
 *  - certificate: PREFIX, "k", operational key, from ms, until ms
 *  - tombstone: PREFIX, "x", kind, target, author key or "", reason, issued ms, until ms, operational key
 */
export const PREFIX = 'mm-moderation/1';
export type TombKind = 'c' | 'p' | 'a'; // case id, photo digest (hex, first 16 bytes of SHA-256), author key
export type Reason = 'inappropriate' | 'spam' | 'scam' | 'other';

export const REASONS: Record<Reason, string> = {
  inappropriate: 'Contenido inapropiado o violento',
  spam: 'No es un caso real (spam)',
  scam: 'Estafa o datos falsos',
  other: 'Otro',
};

export interface Tomb {
  kind: TombKind;
  target: string;
  au: string | null; // author of what it removes, when known
  reason: Reason;
  t: number; // issued, ms
  until: number; // in force until, ms
  op: string; // operational key
  sig: string; // base64url
  cert: { from: number; until: number; sig: string }; // the root's signature over the operational key
}

export const MAX_TOMBS = 5000;
const PK = /^[A-Za-z0-9_-]{43}$/;
const SIG = /^[A-Za-z0-9_-]{86}$/;
const CASE_ID = /^(?:[0-9A-HJKMNP-TV-Z]{26}|mm:\d{1,10})$/;
const DIGEST = /^[0-9a-f]{32}$/;

export const certMessage = (op: string, from: number, until: number) => [PREFIX, 'k', op, String(from), String(until)].join('\n');
export const tombMessage = (x: Omit<Tomb, 'sig' | 'cert'>) =>
  [PREFIX, 'x', x.kind, x.target, x.au ?? '', x.reason, String(x.t), String(x.until), x.op].join('\n');
export const tombKey = (x: Pick<Tomb, 'kind' | 'target'>) => `${x.kind}:${x.target}`;

const enc = (s: string) => new TextEncoder().encode(s);
const int = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
const certOk = new Map<string, Promise<boolean>>();

/**
 * The root's certificate for an operational key, covering the time `t` something was signed at. Cached per root,
 * key and certificate. Tombstones and site attestations (attest.ts) both ride on it.
 */
export async function checkCert(op: string, c: Record<string, unknown> | undefined, t: number, root = MODERATION_ROOT): Promise<boolean> {
  if (!root || !c || !int(c.from) || !int(c.until) || typeof c.sig !== 'string' || !SIG.test(c.sig) || t < c.from || t > c.until) return false;
  const ck = `${root}|${op}|${c.from}|${c.until}|${c.sig}`;
  let ok = certOk.get(ck);
  if (!ok) certOk.set(ck, (ok = verify(root, fromB64url(c.sig), enc(certMessage(op, c.from, c.until)))));
  return ok;
}

/** A tombstone from a peer or the site, or null if anything is off: shape, time, certificate or signature. */
export async function checkTomb(w: unknown, now = Date.now(), root = MODERATION_ROOT): Promise<Tomb | null> {
  if (!root || !w || typeof w !== 'object') return null;
  const x = w as Record<string, unknown>;
  const c = x.cert as Record<string, unknown> | undefined;
  const { kind, target, au, reason, t, until, op, sig } = x;
  if (kind !== 'c' && kind !== 'p' && kind !== 'a') return null;
  if (typeof target !== 'string' || !(kind === 'c' ? CASE_ID : kind === 'p' ? DIGEST : PK).test(target)) return null;
  if (au !== null && !(typeof au === 'string' && PK.test(au))) return null;
  if (typeof reason !== 'string' || !(reason in REASONS)) return null;
  if (!int(t) || !int(until) || until <= now || t > now + 86_400_000) return null;
  if (typeof op !== 'string' || !PK.test(op) || typeof sig !== 'string' || !SIG.test(sig)) return null;
  if (!(await checkCert(op, c, t, root))) return null;
  const tomb = { kind: kind as TombKind, target, au: (au as string | null) ?? null, reason: reason as Reason, t, until, op };
  if (!(await verify(op, fromB64url(sig), enc(tombMessage(tomb))))) return null;
  return { ...tomb, sig, cert: { from: c!.from as number, until: c!.until as number, sig: c!.sig as string } };
}

// ── storage and index ────────────────────────────────────────

export const loadTombs = () => kvGet<Record<string, Tomb>>('tombs', {});

export function pruneTombs(all: Record<string, Tomb>, now = Date.now()): Record<string, Tomb> {
  const live = Object.entries(all).filter(([, x]) => x.until > now);
  return Object.fromEntries(live.sort((a, b) => b[1].t - a[1].t).slice(0, MAX_TOMBS));
}

export interface TombIndex {
  cases: Set<string>;
  photos: Set<string>;
  authors: Set<string>;
}

export function indexTombs(all: Record<string, Tomb>): TombIndex {
  const idx: TombIndex = { cases: new Set(), photos: new Set(), authors: new Set() };
  for (const x of Object.values(all)) (x.kind === 'c' ? idx.cases : x.kind === 'p' ? idx.photos : idx.authors).add(x.target);
  return idx;
}

let cached: Promise<TombIndex> | null = null;
export const tombIndex = () => (cached ??= loadTombs().then(indexTombs));

/** True if a tombstone names this case, its author or any of its photos. Site posts are the site's to remove. */
export function isRemoved(c: Pick<PetCase, 'id' | 'au' | 'pd' | 'hdd' | 'gal'>, idx: TombIndex): boolean {
  if (c.au === MM_AUTHOR) return false;
  if (idx.cases.has(c.id) || idx.authors.has(c.au)) return true;
  if (!idx.photos.size) return false;
  const ds = [c.pd, c.hdd, ...(c.gal ?? []).flatMap((g) => [g.d, g.hd])];
  return ds.some((d) => !!d && idx.photos.has(toHex(d)));
}

/** Checks and stores tombstones, then deletes what they name. Returns how many were new. */
export async function applyTombs(wires: unknown): Promise<number> {
  if (!Array.isArray(wires) || !wires.length) return 0;
  const all = await loadTombs();
  let n = 0;
  for (const w of wires.slice(0, MAX_TOMBS)) {
    const x = await checkTomb(w);
    if (x && !all[tombKey(x)]) {
      all[tombKey(x)] = x;
      n++;
    }
  }
  if (!n) return 0;
  await kvSet('tombs', pruneTombs(all));
  cached = null;
  await enforceTombs();
  return n;
}

/** Deletes the cases tombstones name. Mine stay on my phone (they stop travelling: see sync.ts delta). */
export async function enforceTombs(): Promise<number> {
  const idx = await tombIndex();
  if (!idx.cases.size && !idx.photos.size && !idx.authors.size) return 0;
  let n = 0;
  for (const c of await (await db()).getAll('cases')) {
    if (!c.mine && isRemoved(c, idx)) {
      await deleteCase(c.id);
      n++;
    }
  }
  if (n) changed();
  return n;
}

/** Tombstones about a key: removals of its cases, photos or the key itself (person page). */
export const tombsAbout = (pk: string, all: Record<string, Tomb>) => Object.values(all).filter((x) => x.au === pk || (x.kind === 'a' && x.target === pk));

// ── travel ───────────────────────────────────────────────────

export const tombBloom = async (): Promise<BloomData> => makeBloom(Object.values(await loadTombs()).map(tombKey));

/** Tombstones the peer lacks, newest first. Empty for phones that do not understand them. */
export async function tombDelta(peer: BloomData | undefined, limit = MAX_TOMBS): Promise<Tomb[]> {
  if (!peer) return [];
  return Object.values(await loadTombs())
    .filter((x) => !bloomHas(peer, tombKey(x)))
    .sort((a, b) => b.t - a.t)
    .slice(0, limit);
}

const PULL_EVERY = 6 * 3600_000;

/** Fetches new tombstones from misionmascota.org, at most every 6 hours unless forced. Quiet when offline. */
export async function pullTombs(force = false): Promise<number> {
  if (!MODERATION_ROOT || !navigator.onLine) return 0;
  const at = await kvGet<number>('tombAt', 0);
  if (!force && Date.now() - at < PULL_EVERY) return 0;
  let since = await kvGet<number>('tombSince', 0);
  let n = 0;
  try {
    for (let page = 0; page < 20; page++) {
      const res = await fetch(`${MM_API}/app-moderation/tombstones?since=${since}`, { headers: { Accept: 'application/json' } });
      if (!res.ok) break;
      const body = (await res.json()) as { tombstones?: unknown[]; next?: number };
      const list = Array.isArray(body.tombstones) ? body.tombstones : [];
      n += await applyTombs(list);
      if (typeof body.next === 'number' && body.next > since) since = body.next;
      if (list.length < 500) break;
    }
    await kvSet('tombSince', since);
    await kvSet('tombAt', Date.now());
  } catch {
    /* offline or the site is down: next time */
  }
  return n;
}

// ── reporting ────────────────────────────────────────────────

export class ReportError extends Error {}

/** What the reporter saw, for staff: the case's fields, its author, version and public contact. */
export function reportDocument(c: PetCase): Record<string, unknown> {
  const doc: Record<string, unknown> = { ...caseDocument(c), au: c.au, v: c.v, name: c.name, contact: c.contact, links: c.links ?? null, url: c.url };
  return Object.fromEntries(Object.entries(doc).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length)));
}

/** The small copies of its photos: thumbnail and gallery thumbnails, up to 6. */
async function thumbs(c: PetCase): Promise<Uint8Array[]> {
  const out: Uint8Array[] = c.photo ? [c.photo] : [];
  for (const g of c.gal ?? []) {
    if (out.length >= 6) break;
    const b = await getBlob(g.d);
    if (b) out.push(b);
  }
  return out;
}

/** Sends a report to misionmascota.org. Throws ReportError with the site's words, TypeError offline. */
export async function sendReport(c: PetCase, reason: Reason, note: string): Promise<void> {
  const { pk } = await identity();
  const json = JSON.stringify(reportDocument(c));
  const photos = await thumbs(c);
  const t = Date.now();
  const fields = [await sha256Hex(json), (await Promise.all(photos.map((p) => sha256Hex(p)))).join(','), reason, await sha256Hex(note)];
  const sig = toB64url(await sign(enc(signedMessage('report', pk, t, fields))));
  const form = new FormData();
  form.set('au', pk);
  form.set('t', String(t));
  form.set('sig', sig);
  form.set('reason', reason);
  if (note) form.set('note', note);
  form.set('case', json);
  photos.forEach((p, i) => {
    const copy = new Uint8Array(p.byteLength);
    copy.set(p);
    const webp = isWebp(copy);
    form.append('photos[]', new Blob([copy], { type: webp ? 'image/webp' : 'image/jpeg' }), `foto${i + 1}.${webp ? 'webp' : 'jpg'}`);
  });
  const res = await fetch(`${MM_API}/app-moderation/reports`, { method: 'POST', body: form, headers: { Accept: 'application/json' } });
  if (res.status === 429) throw new ReportError('misionmascota.org recibió muchas denuncias seguidas. Probá de nuevo en unos minutos.');
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const all = body?.errors ? Object.values(body.errors as Record<string, string[]>).flat().filter(Boolean) : [];
    throw new ReportError(all[0] || body?.message || `misionmascota.org respondió con un error (HTTP ${res.status}).`);
  }
}
