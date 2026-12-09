/**
 * Seen cases also go to misionmascota.org, where they become sightings ("avistamientos rápidos") that the site's team
 * reviews and compares with the lost posts there. On by default, off in Ajustes, and only while the site's config says
 * `sightings: true`. Nothing about the person goes with it: the case (MEIDAM-AR codes, no contact) and its photos,
 * signed with the phone key so the site keeps each case once. Sent once per case; later edits stay on the phones.
 *
 * The site's half is App\Services\MobileApp\AppSightings.
 */
import { kvGet, kvSet } from './db';
import { identity, sign } from './identity';
import { toB64url } from './bytes';
import { MM_API } from './mm';
import { caseDocument, isWebp, photosOf, sha256Hex, signedMessage, siteConfig } from './publish';
import type { PetCase } from './types';

export const MAX_PHOTOS = 5; // StoreAppSightingRequest::MAX_PHOTOS
export const SEND_DAYS = 30; // older sightings are of little use to a family searching now
const DAY = 86400000;

/** Kept per case in kv, never signed or shared. */
export interface SentSighting {
  id: number | null; // the sighting's number on the site
  at: number; // when the site took it, ms
  refused?: string | null; // the site's words when it refused this version
  v?: number; // the case version it refused; a new version is tried again
}

const key = (caseId: string) => `sight:${caseId}`;

export const getSentSighting = (caseId: string) => kvGet<SentSighting | null>(key(caseId), null);

/** My open seen cases from the last weeks, with a photo and a place: what the site can use. */
export function canReport(c: PetCase, now = Date.now()): boolean {
  if (c.mine !== 1 || c.src !== 'me' || c.kind !== 'S' || c.st !== 'A' || c.exp <= now) return false;
  if (!c.photo || (c.lat == null && !c.city?.trim())) return false;
  return now - Date.parse(c.date) <= SEND_DAYS * DAY;
}

/** Whether this case still has to go: never sent, or refused in an older version. */
export async function due(c: PetCase): Promise<boolean> {
  const s = await getSentSighting(c.id);
  return !s || (!!s.refused && (s.v ?? 0) < c.v);
}

/** The case as the site reads it; seen cases also carry the collar colour (it proves nothing about an owner). */
export function sightingDocument(c: PetCase): Record<string, unknown> {
  const doc = caseDocument(c);
  if (c.collar === 'Y' && c.collarHex) doc.collarHex = c.collarHex;
  return doc;
}

/** Sends one case. Throws TypeError offline, an Error with the site's words when it refuses. */
export async function sendSighting(c: PetCase): Promise<SentSighting> {
  const { pk } = await identity();
  const json = JSON.stringify(sightingDocument(c));
  const photos = await photosOf(c, MAX_PHOTOS);
  const t = Date.now();
  const fields = [await sha256Hex(json), (await Promise.all(photos.map((p) => sha256Hex(p)))).join(',')];
  const sig = toB64url(await sign(new TextEncoder().encode(signedMessage('sighting', pk, t, fields))));

  const form = new FormData();
  form.set('au', pk);
  form.set('t', String(t));
  form.set('sig', sig);
  form.set('case', json);
  photos.forEach((p, i) => {
    const webp = isWebp(p);
    const copy = new Uint8Array(p.byteLength);
    copy.set(p);
    form.append('photos[]', new Blob([copy], { type: webp ? 'image/webp' : 'image/jpeg' }), `foto${i + 1}.${webp ? 'webp' : 'jpg'}`);
  });

  const res = await fetch(`${MM_API}/app-sightings`, { method: 'POST', body: form, headers: { Accept: 'application/json' } });
  if (res.status === 429) throw Object.assign(new Error('too many'), { later: true });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const first = body?.errors ? (Object.values(body.errors as Record<string, string[]>)[0]?.[0] ?? null) : null;
    // A closed switch, a full daily cap or a clock off by minutes may change: try again later, not as a refusal.
    if (body?.errors?.case || body?.errors?.sig || res.status >= 500) throw Object.assign(new Error(first ?? `HTTP ${res.status}`), { later: true });
    const refused: SentSighting = { id: null, at: Date.now(), refused: first ?? body?.message ?? `HTTP ${res.status}`, v: c.v };
    await kvSet(key(c.id), refused);
    throw new Error(refused.refused!);
  }
  const sent: SentSighting = { id: body?.id ?? null, at: Date.now() };
  await kvSet(key(c.id), sent);
  return sent;
}

let running: Promise<number> | null = null;
const queued = new Map<string, PetCase>(); // asked for while a run was going: its own list may predate them

/** One pass over these cases. `stop` when the site or the network says later: the rest wait for the next occasion. */
async function sendSome(cases: PetCase[]): Promise<{ n: number; stop: boolean }> {
  let n = 0;
  if (!navigator.onLine) return { n, stop: true };
  const todo: PetCase[] = [];
  for (const c of cases) if (canReport(c) && (await due(c))) todo.push(c);
  if (!todo.length) return { n, stop: false };
  if (!(await siteConfig())?.sightings) return { n, stop: true };
  for (const c of todo) {
    try {
      await sendSighting(c);
      n++;
    } catch (e) {
      if (e instanceof TypeError || (e as { later?: boolean }).later) return { n, stop: true }; // offline, busy or closed
      console.warn('sighting refused', c.id, e);
    }
  }
  return { n, stop: false };
}

/**
 * Sends my seen cases the site has not taken yet. Quiet: errors are logged and the next occasion (start, reconnecting,
 * saving a case) tries again. Never two at once: cases asked for during a run go in a pass right after it, so a case
 * saved while the start-up run is busy is not lost. Returns how many the site took.
 */
export function flushSightings(cases: PetCase[], wanted: boolean): Promise<number> {
  if (!wanted) return running ?? Promise.resolve(0);
  for (const c of cases) queued.set(c.id, c);
  running ??= (async () => {
    let n = 0;
    try {
      while (queued.size) {
        const batch = [...queued.values()];
        queued.clear();
        const r = await sendSome(batch);
        n += r.n;
        if (r.stop) break;
      }
    } catch (e) {
      console.warn('sightings failed', e);
    } finally {
      queued.clear(); // stopped early: app.cases goes again at the next occasion
      running = null;
    }
    return n;
  })();
  return running;
}
