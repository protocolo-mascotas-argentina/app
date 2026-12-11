/**
 * Optional: publish one of my lost or found cases on misionmascota.org. The site keeps it hidden until the family types
 * the code it e-mails (or opens the link in that e-mail); after that it is a normal post there, and the case here gets
 * its address in the signed `url` slot, so every phone can tell the two copies are the same animal.
 *
 * Every write is signed with this phone's key, the same one that signs the case: only this phone can later close the
 * post from the app. The site's half is App\Services\MobileApp in misionmascota.
 */
import { db, deleteCase, getBlob, kvGet, kvSet, putCase } from './db';
import { identity, sign } from './identity';
import { toB64url, toHex } from './bytes';
import { MM_API } from './mm';
import { signCase } from './wire';
import { linkedImportIds } from './linked';
import { comparable } from './match';
import type { PetCase } from './types';

export const PREFIX = 'mm-app-case/1';
export const STORY_MIN = 30;
export const MAX_PHOTOS = 6;

export type Privacy = 1 | 2 | 3;

export type PublishStatus = 'pending' | 'publishing' | 'published' | 'failed' | 'closed';

/** What the site says about a sent case. */
export interface SiteStatus {
  status: PublishStatus;
  email: string; // masked
  resends_left: number;
  code_expires_at: string | null;
  failure: string | null;
  pet_id: number | null;
  url: string | null;
  post_status: 'active' | 'reunited' | 'expired' | 'closed' | null;
  heartbeat_at?: string | null; // last sign of life from the family on the site (a velita, a renewal, a check-in)
}

/** Kept per case in kv, never signed or shared: the token is the only way back to the case on the site. */
export interface Publication extends SiteStatus {
  token: string;
  closeWanted?: 'R' | 'I' | null; // a close the site has not heard yet (offline)
  beatWanted?: 1 | null; // a heartbeat the site has not heard yet (offline)
  checkedAt?: number; // when the site's status was last read, ms (heartbeat.ts reads it at most once a day)
  dismissed?: 1; // "closed on the site" banner answered with "no"
}

export interface SiteConfig {
  accepting: boolean;
  relay?: boolean; // the site carries knocks between phones (lib/relay.ts); missing on older sites
  sightings?: boolean; // the site takes seen cases as sightings (lib/sightings.ts); missing on older sites
  reports?: boolean; // the site takes reports about received cases (lib/moderation.ts); missing on older sites
  carries?: boolean; // the site takes carry receipts (lib/spread.ts); missing on older sites
  staff?: boolean; // accounts can link this phone (lib/staff.ts); the old name of `account`
  account?: boolean; // any account can link this phone (lib/staff.ts); missing on older sites
  review?: boolean; // sightings without an account wait for a moderator (lib/sightings.ts)
  review_hours?: number; // ...and are approved by themselves after this many hours; 0: never
  stats?: boolean; // the site takes usage statistics (lib/stats.ts); missing on older sites
  stats_salt?: { id: string; s: string }; // this year's salt for hashed case IDs in them
  terms_url: string;
  privacy_url: string;
}

const key = (caseId: string) => `pub:${caseId}`;

export const getPublication = (caseId: string) => kvGet<Publication | null>(key(caseId), null);
const savePublication = (caseId: string, p: Publication | null) => kvSet(key(caseId), p);

let config: Promise<SiteConfig | null> | null = null;
let configAt = 0;
const CONFIG_TTL = 10 * 60_000; // tabs and installed apps stay open for days: a switch flipped on the site shows within minutes

/** Whether the site takes cases from the app right now. Asked again after a few minutes; null when it cannot be reached. */
export function siteConfig(now = Date.now()): Promise<SiteConfig | null> {
  if (config && now - configAt > CONFIG_TTL) config = null;
  if (!config) configAt = now;
  config ??= fetch(`${MM_API}/app-cases/config`, { headers: { Accept: 'application/json' } })
    .then((r) => (r.ok ? (r.json() as Promise<SiteConfig>) : null))
    .catch(() => null)
    .then((c) => {
      if (!c) config = null; // try again next time
      return c;
    });
  return config;
}

/** Only lost and found cases of mine can go to the site. */
export const canPublish = (c: PetCase) => c.mine === 1 && c.src === 'me' && (c.kind === 'L' || c.kind === 'F');

/**
 * What the site should refuse, in words, so the form can say it before sending. Stricter than saving on the phone
 * (comparable in match.ts): a post there is read by people, so it needs a photo, a story and a locality too.
 */
export function publishProblems(c: PetCase): string[] {
  const out: string[] = [];
  if (!c.photo) out.push('Agregá una foto del animal.');
  if (c.kind === 'L' && !c.name?.trim()) out.push('Escribí el nombre de tu mascota.');
  if ((c.desc?.trim().length ?? 0) < STORY_MIN) out.push(`Contá qué pasó en la descripción (al menos ${STORY_MIN} letras): es lo que leen los grupos de búsqueda.`);
  if (!comparable(c)) out.push('Elegí el tamaño y al menos un color.');
  if (c.kind === 'L' && c.sex === 'U') out.push('Elegí si es macho o hembra: quien busca a su mascota lo sabe.');
  if (!c.state) out.push('Elegí la provincia.');
  if (!c.city?.trim()) out.push('Completá la localidad: el sitio lista los casos por localidad.');
  return out;
}

/** The case as the site reads it: MEIDAM-AR codes, nothing about the phone or its contacts. */
export function caseDocument(c: PetCase): Record<string, unknown> {
  const doc: Record<string, unknown> = {
    id: c.id, kind: c.kind, sp: c.sp, name: c.kind === 'L' ? c.name : null, sex: c.sex, size: c.size, coat: c.coat,
    pat: c.pat, colors: c.colors, breed: c.breed, desc: c.desc, date: c.date, state: c.state, city: c.city, zone: c.zone,
    lat: c.lat, lng: c.lng, neu: c.neu ?? null, eyes: c.eyes ?? null, eyes2: c.eyes2 ?? null, tail: c.tail ?? null,
    collar: c.collar ?? null, idtag: c.idtag ?? null,
  };
  return Object.fromEntries(Object.entries(doc).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length)));
}

/** The exact text the site checks the signature against (AppCaseSignature::message). */
export type SignedAction = 'submit' | 'close' | 'heartbeat' | 'relay-pull' | 'sighting' | 'report' | 'attest' | 'staff-link' | 'staff-me' | 'staff-unlink' | 'staff-queue' | 'staff-act' | 'sighting-status';
export function signedMessage(action: SignedAction, au: string, t: number, fields: string[]): string {
  return [PREFIX, action, au, String(t), ...fields].join('\n');
}

export { savePublication };

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', copy)));
}

/** The best copy of each photo on this phone: HD where there is one. Up to `max`. */
export async function photosOf(c: PetCase, max = MAX_PHOTOS): Promise<Uint8Array[]> {
  const out: Uint8Array[] = [];
  const main = c.hd ?? c.photo;
  if (main) out.push(main);
  for (const g of c.gal ?? []) {
    if (out.length >= max) break;
    const bytes = (await getBlob(g.hd)) ?? (await getBlob(g.d));
    if (bytes) out.push(bytes);
  }
  return out;
}

export const isWebp = (b: Uint8Array) => b.length > 12 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;

/** Reads the site's answer; a refusal becomes an Error carrying the site's own words. */
async function answer(res: Response): Promise<SiteStatus & { token?: string }> {
  if (res.status === 429) throw new Error('Demasiados intentos. Esperá un minuto y probá de nuevo.');
  if (res.status === 404) throw Object.assign(new Error('misionmascota.org ya no tiene este envío. Volvé a mandarlo.'), { gone: true });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const first = body?.errors ? (Object.values(body.errors as Record<string, string[]>)[0]?.[0] ?? null) : null;
    throw new Error(first ?? body?.message ?? `misionmascota.org respondió ${res.status}`);
  }
  return body;
}

/** Sends the case. The site mails a code to `email`; nothing is public until it is typed back. */
export async function submitCase(c: PetCase, opts: { email: string; phone: string; privacy: Privacy }): Promise<Publication> {
  const problems = publishProblems(c);
  if (problems.length) throw new Error(problems[0]);
  const { pk } = await identity();
  const email = opts.email.trim().toLowerCase();
  const phone = opts.phone.trim();
  const privacy = String(opts.privacy);
  const json = JSON.stringify(caseDocument(c));
  const photos = await photosOf(c);
  const t = Date.now();
  const fields = [await sha256Hex(json), email, phone, privacy, (await Promise.all(photos.map((p) => sha256Hex(p)))).join(',')];
  const sig = toB64url(await sign(new TextEncoder().encode(signedMessage('submit', pk, t, fields))));

  const form = new FormData();
  form.set('au', pk);
  form.set('t', String(t));
  form.set('sig', sig);
  form.set('case', json);
  form.set('email', email);
  if (phone) form.set('phone', phone);
  form.set('privacy', privacy);
  photos.forEach((p, i) => {
    const webp = isWebp(p);
    const copy = new Uint8Array(p.byteLength);
    copy.set(p);
    form.append('photos[]', new Blob([copy], { type: webp ? 'image/webp' : 'image/jpeg' }), `foto${i + 1}.${webp ? 'webp' : 'jpg'}`);
  });

  const res = await fetch(`${MM_API}/app-cases`, { method: 'POST', body: form, headers: { Accept: 'application/json' } });
  const body = await answer(res);
  const pub: Publication = { ...strip(body), token: body.token! };
  await savePublication(c.id, pub);
  await kvSet('publishEmail', email);
  return pub;
}

async function call(caseId: string, path: string, init?: RequestInit): Promise<Publication> {
  const pub = await getPublication(caseId);
  if (!pub) throw new Error('Este caso no se mandó a misionmascota.org.');
  try {
    const res = await fetch(`${MM_API}/app-cases/${encodeURIComponent(pub.token)}${path}`, {
      ...init,
      headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
    });
    const next: Publication = { ...pub, ...strip(await answer(res)) };
    await savePublication(caseId, next);
    if (next.url && next.pet_id) await linkCase(caseId, next.url);
    // A verified or closed publication changes what the site vouches for about my key (attest.ts).
    if (path === '/verify' || path === '/close') void import('./attest').then((m) => m.fetchMyAtt(true)).catch(() => {});
    return next;
  } catch (e) {
    if ((e as { gone?: boolean }).gone) await savePublication(caseId, null);
    throw e;
  }
}

export const verifyCode = (caseId: string, code: string) =>
  call(caseId, '/verify', { method: 'POST', body: JSON.stringify({ code: code.replace(/\s+/g, '') }) });

export const resendCode = (caseId: string) => call(caseId, '/resend', { method: 'POST' });

export const refreshPublication = (caseId: string) => call(caseId, '');

/**
 * Tells the site the family closed the case here. Kept until the site hears it, so a close made offline goes out
 * when the phone is back online.
 */
export async function closeOnSite(caseId: string, st: 'R' | 'I'): Promise<void> {
  const pub = await getPublication(caseId);
  if (!pub || !pub.pet_id) return;
  await savePublication(caseId, { ...pub, closeWanted: st });
  const { pk } = await identity();
  const t = Date.now();
  const sig = toB64url(await sign(new TextEncoder().encode(signedMessage('close', pk, t, [caseId, st]))));
  try {
    const next = await call(caseId, '/close', { method: 'POST', body: JSON.stringify({ au: pk, t, sig, status: st }) });
    await savePublication(caseId, { ...next, closeWanted: null });
  } catch (e) {
    // No connection: keep it for later. A refusal from the site will not change by retrying.
    if (!(e instanceof TypeError)) {
      const cur = await getPublication(caseId);
      if (cur) await savePublication(caseId, { ...cur, closeWanted: null });
    }
    throw e;
  }
}

/**
 * Tells the site the family still searches (lost) or still keeps the animal (found): there it lights a velita, which
 * renews the post when due. Kept until the site hears it, like a close. Quiet when the case is not on the site.
 */
export async function heartbeatOnSite(caseId: string): Promise<Publication | null> {
  const pub = await getPublication(caseId);
  if (!pub || !pub.pet_id || pub.status === 'closed') return null;
  await savePublication(caseId, { ...pub, beatWanted: 1 });
  const { pk } = await identity();
  const t = Date.now();
  const sig = toB64url(await sign(new TextEncoder().encode(signedMessage('heartbeat', pk, t, [caseId]))));
  try {
    const next = await call(caseId, '/heartbeat', { method: 'POST', body: JSON.stringify({ au: pk, t, sig }) });
    const done = { ...next, beatWanted: null, checkedAt: Date.now() };
    await savePublication(caseId, done);
    return done;
  } catch (e) {
    // No connection: keep it for later. A refusal from the site will not change by retrying.
    if (!(e instanceof TypeError)) {
      const cur = await getPublication(caseId);
      if (cur) await savePublication(caseId, { ...cur, beatWanted: null });
    }
    throw e;
  }
}

export async function dismissSiteClosed(caseId: string): Promise<void> {
  const pub = await getPublication(caseId);
  if (pub) await savePublication(caseId, { ...pub, dismissed: 1 });
}

/** Sends closes that waited for a connection. Quiet: it runs again next time. */
export async function flushCloses(cases: PetCase[]): Promise<void> {
  for (const c of cases) {
    if (!canPublish(c)) continue;
    const pub = await getPublication(c.id);
    if (pub?.closeWanted) await closeOnSite(c.id, pub.closeWanted).catch(() => {});
  }
}

/**
 * Writes the post's address into my case (signed, so it travels) and drops the imported copy of the same post,
 * if this phone had one.
 */
export async function linkCase(caseId: string, url: string): Promise<void> {
  const d = await db();
  const c = await d.get('cases', caseId);
  if (!c || !c.mine || c.url === url) return void (await dropLinkedImports());
  await putCase(await signCase({ ...c, url, v: c.v + 1, t: Date.now() }));
  await dropLinkedImports();
}

/** Deletes imported posts that are a phone case published on the site, so the same animal is not listed twice. */
export async function dropLinkedImports(): Promise<number> {
  const d = await db();
  const all = await d.getAll('cases');
  const linked = linkedImportIds(all);
  let n = 0;
  for (const c of all) {
    if (c.src === 'mm' && linked.has(c.id) && !c.mine) {
      await deleteCase(c.id);
      n++;
    }
  }
  return n;
}

function strip(b: SiteStatus & { token?: string }): SiteStatus {
  return {
    status: b.status, email: b.email, resends_left: b.resends_left, code_expires_at: b.code_expires_at,
    failure: b.failure, pet_id: b.pet_id, url: b.url, post_status: b.post_status, heartbeat_at: b.heartbeat_at ?? null,
  };
}
