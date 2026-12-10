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
import { cosign } from './staff';

export const MAX_PHOTOS = 5; // StoreAppSightingRequest::MAX_PHOTOS
export const SEND_DAYS = 30; // older sightings are of little use to a family searching now
const DAY = 86400000;

/** The site's review window (AppSightingReview): waiting, out after review, kept back, or out at once with an account. */
export type Review = 'pending' | 'approved' | 'rejected' | 'trusted';
const reviewOf = (r: unknown): Review | null => (r === 'pending' || r === 'approved' || r === 'rejected' || r === 'trusted' ? r : null);

/** Kept per case in kv, never signed or shared. */
export interface SentSighting {
  id: number | null; // the sighting's number on the site
  at: number; // when the site took it, ms
  refused?: string | null; // the site's words when it refused this version
  reasons?: string[]; // every reason the site gave for that refusal
  v?: number; // the case version it refused; a new version is tried again
  review?: Review | null; // where it stands in the site's review window (null: it never went in)
  checked?: number; // when `review` was last asked, ms
  archived?: boolean; // the site pruned it after months without news (PetPostPruner): nothing more will change
}

/** Why sending failed, in words for the person: the site's own reasons, or ours. */
export class SightingError extends Error {
  constructor(public reasons: string[], public later = false) {
    super(reasons[0] ?? 'No se pudo mandar.');
  }
}

const key = (caseId: string) => `sight:${caseId}`;

export const getSentSighting = (caseId: string) => kvGet<SentSighting | null>(key(caseId), null);

/** My open seen cases from the last weeks, with a photo and a place: what the site can use. */
export function canReport(c: PetCase, now = Date.now()): boolean {
  return !reportProblems(c, now).length;
}

/** What keeps this case from going to the site, in words; empty when it can go. */
export function reportProblems(c: PetCase, now = Date.now()): string[] {
  if (c.mine !== 1 || c.src !== 'me' || c.kind !== 'S') return ['Solo se mandan los avistajes cargados en este teléfono.'];
  const out: string[] = [];
  if (c.st !== 'A') out.push('El caso está cerrado.');
  else if (c.exp <= now) out.push('El caso venció.');
  if (!c.photo) out.push('Agregá una foto del animal.');
  if (c.lat == null && !c.city?.trim()) out.push('Marcá el lugar en el mapa o escribí la localidad.');
  const age = now - Date.parse(c.date);
  if (!(age <= SEND_DAYS * DAY)) out.push(`La fecha del avistaje tiene que ser de los últimos ${SEND_DAYS} días.`);
  return out;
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
  const message = new TextEncoder().encode(signedMessage('sighting', pk, t, fields));
  const sig = toB64url(await sign(message));
  const account = await cosign(message); // linked: out without the wait, credited to the account (staff.ts)

  const form = new FormData();
  form.set('au', pk);
  form.set('t', String(t));
  form.set('sig', sig);
  if (account) {
    form.set('ak', account.ak);
    form.set('asig', account.asig);
  }
  form.set('case', json);
  photos.forEach((p, i) => {
    const webp = isWebp(p);
    const copy = new Uint8Array(p.byteLength);
    copy.set(p);
    form.append('photos[]', new Blob([copy], { type: webp ? 'image/webp' : 'image/jpeg' }), `foto${i + 1}.${webp ? 'webp' : 'jpg'}`);
  });

  const res = await fetch(`${MM_API}/app-sightings`, { method: 'POST', body: form, headers: { Accept: 'application/json' } });
  if (res.status === 429) throw new SightingError(['misionmascota.org recibió muchos envíos seguidos. Probá de nuevo en unos minutos.'], true);
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const all = body?.errors ? Object.values(body.errors as Record<string, string[]>).flat().filter(Boolean) : [];
    const reasons = all.length ? all : [body?.message || `misionmascota.org respondió con un error (HTTP ${res.status}).`];
    // A closed switch, a full daily cap or a clock off by minutes may change: try again later, not as a refusal.
    if (body?.errors?.case || body?.errors?.sig || body?.errors?.asig || res.status >= 500) throw new SightingError(reasons, true);
    await kvSet(key(c.id), { id: null, at: Date.now(), refused: reasons[0], reasons, v: c.v } satisfies SentSighting);
    throw new SightingError(reasons);
  }
  const sent: SentSighting = {
    id: body?.id ?? null,
    at: Date.now(),
    review: reviewOf(body?.review),
    checked: Date.now(),
    ...(body?.status === 'archived' ? { archived: true } : {}),
  };
  await kvSet(key(c.id), sent);
  return sent;
}

let running: Promise<number> | null = null;
const queued = new Map<string, PetCase>(); // asked for while a run was going: its own list may predate them
let sending: Promise<unknown> | null = null; // a send by hand (resendSighting); a run waits for it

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
      if (e instanceof TypeError || (e as SightingError).later) return { n, stop: true }; // offline, busy or closed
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
        if (sending) await sending;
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

export const RESEND_GAP = 60_000; // one try by hand per case a minute: the site counts every send against a daily cap
const tryKey = (caseId: string) => `sightTry:${caseId}`;

export type ResendResult = { ok: true; sent: SentSighting; already: boolean } | { ok: false; reasons: string[]; wait?: number };

/**
 * Sends one case by hand, from its page, and says why when it cannot. Guards: a case the site already took is not
 * sent again; one try a minute per case, kept in kv so reloading does not skip it; never alongside a running flush,
 * which may be sending the same case.
 */
export async function resendSighting(c: PetCase, wanted: boolean, now?: number): Promise<ResendResult> {
  if (!wanted) return { ok: false, reasons: ['El envío de avistajes está apagado en Ajustes → Funciones con internet.'] };
  const problems = reportProblems(c, now);
  if (problems.length) return { ok: false, reasons: problems };
  while (running || sending) await (running ?? sending); // a run or another tap may be sending this very case
  const job = resendNow(c, now ?? Date.now());
  sending = job.catch(() => null).finally(() => (sending = null));
  return job;
}

async function resendNow(c: PetCase, now: number): Promise<ResendResult> {
  const prev = await getSentSighting(c.id);
  if (prev && !prev.refused) return { ok: true, sent: prev, already: true };
  const last = await kvGet<number>(tryKey(c.id), 0);
  if (now - last < RESEND_GAP) {
    const wait = Math.ceil((RESEND_GAP - (now - last)) / 1000);
    return { ok: false, reasons: [`Esperá ${wait} segundos antes de volver a intentar.`], wait };
  }
  if (!navigator.onLine) return { ok: false, reasons: ['Sin conexión: se manda solo cuando vuelva internet.'] };
  const cfg = await siteConfig();
  if (!cfg) return { ok: false, reasons: ['No se pudo conectar con misionmascota.org. Probá más tarde.'] };
  if (!cfg.sightings) return { ok: false, reasons: ['Por ahora misionmascota.org no está recibiendo avistajes desde la app.'] };
  await kvSet(tryKey(c.id), now);
  try {
    return { ok: true, sent: await sendSighting(c), already: false };
  } catch (e) {
    if (e instanceof SightingError) return { ok: false, reasons: e.reasons };
    if (e instanceof TypeError) return { ok: false, reasons: ['Sin conexión con misionmascota.org. Probá de nuevo en un rato.'] };
    return { ok: false, reasons: [(e as Error).message || 'No se pudo mandar.'] };
  }
}

const CHECK_GAP = 10 * 60_000; // asking again sooner tells nothing new: a moderator or the window's end
export const ARCHIVE_AFTER = 30 * DAY; // the site never prunes a sighting sooner (PruningSettings::seenAfterDays ≥ 30)
const ARCHIVE_GAP = DAY; // after review only archiving is left to learn: once a day is plenty

/** Whether asking the site can tell anything new about this sighting now. */
function worthAsking(s: SentSighting, now: number): boolean {
  if (s.archived) return false;
  const settled = !!s.review && s.review !== 'pending';
  if (settled && now - s.at < ARCHIVE_AFTER) return false;
  return !s.checked || now - s.checked >= (settled ? ARCHIVE_GAP : CHECK_GAP);
}

/**
 * Asks the site where a sighting stands now (in review, out, kept back, archived), for its page. In review or never
 * asked: at most every few minutes. Settled: only once it is old enough to be archived, once a day. Archived: never
 * again. Quiet when offline. Returns the kept record, updated.
 */
export async function refreshSighting(caseId: string, now = Date.now()): Promise<SentSighting | null> {
  const s = await getSentSighting(caseId);
  if (!s?.id || s.refused || !navigator.onLine) return s;
  if (!worthAsking(s, now)) return s;
  const { pk } = await identity();
  const t = Date.now();
  const ids = [s.id];
  const sig = toB64url(await sign(new TextEncoder().encode(signedMessage('sighting-status', pk, t, [ids.join(',')]))));
  try {
    const res = await fetch(`${MM_API}/app-sightings/status`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ au: pk, t, sig, ids }),
    });
    if (!res.ok) return s;
    const found = ((await res.json()) as { sightings?: { id: number; status?: unknown; review?: unknown }[] }).sightings?.find((x) => x.id === s.id);
    // Archived answers carry no review: keep the last one, it says how the sighting went out.
    const next: SentSighting =
      found?.status === 'archived'
        ? { ...s, checked: now, archived: true }
        : { ...s, checked: now, ...(found ? { review: reviewOf(found.review) } : {}) };
    await kvSet(key(caseId), next);
    return next;
  } catch {
    return s;
  }
}
