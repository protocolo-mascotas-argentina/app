/**
 * Optional link to misionmascota.org: imports public posts and asks its match engine.
 * Uses the public read-only API (CORS open, GET only). The app works fully without it.
 */
import { db, changed, kvGet, kvSet } from './db';
import { DAY, today } from './geo';
import { makeThumb } from './image';
import { MM_AUTHOR } from './wire';
import { colorNamesToHex, COLOR_BY_HEX, COLORS } from './vocab';
import { toMeidam } from './meidam';
import { linkedImportIds } from './linked';
import type { Interest, Kind, PetCase } from './types';
import { countArrivals } from './stats';

export const MM_API = (import.meta.env.VITE_MM_API as string | undefined) ?? 'https://misionmascota.org/api/v1';

export interface MMPet {
  id: number;
  type: 'lost' | 'found' | 'seen';
  status: 'active' | 'reunited' | 'unknown';
  species: 'dog' | 'cat' | null;
  pet_name: string;
  characteristics: {
    breed: string | null; size: number | null; gender: string | null; colors: string | null;
    coat_length: number | null; description: string | null;
  };
  location: { city: string | null; province: string | null; lat: number | null; lng: number | null };
  dates: { event_at: string; posted_at: string };
  story: string | null;
  photo: { thumbnail: string | null; full: string | null } | null;
  url: string;
}

const KIND_OF: Record<MMPet['type'], Kind> = { lost: 'L', found: 'F', seen: 'S' };

export function fromMM(p: MMPet): PetCase | null {
  if (!p.species || !KIND_OF[p.type] || !/^\d{4}-\d{2}-\d{2}/.test(p.dates?.event_at ?? '')) return null;
  const ch = p.characteristics ?? ({} as MMPet['characteristics']);
  const g = (ch.gender ?? '').toLowerCase();
  const date = p.dates.event_at.slice(0, 10);
  const text = (s: string | null | undefined, max: number) => (s ? s.trim().slice(0, max) || null : null);
  const size = ch.size && ch.size >= 1 && ch.size <= 5 ? ch.size : null;
  const coat = ch.coat_length != null && ch.coat_length >= 0 && ch.coat_length <= 3 ? ch.coat_length : null;
  const thumb = p.photo?.thumbnail ?? p.photo?.full ?? null;
  return {
    id: `mm:${p.id}`,
    kind: KIND_OF[p.type],
    st: p.status === 'reunited' ? 'R' : 'A',
    sp: p.species === 'dog' ? 'D' : 'C',
    name: text(p.pet_name, 100),
    sex: g.startsWith('m') ? 'M' : g.startsWith('h') || g === 'f' ? 'F' : 'U',
    size, coat, pat: null,
    colors: colorNamesToHex(ch.colors),
    breed: text(ch.breed, 80),
    desc: text(ch.description, 2000) ?? text(p.story, 2000),
    date,
    state: text(p.location?.province, 60),
    city: text(p.location?.city, 60),
    zone: null,
    lat: p.location?.lat ?? null,
    lng: p.location?.lng ?? null,
    photo: null, pd: null, hd: null, hdd: null,
    photoUrl: thumb && thumb.startsWith('https://misionmascota.org/') ? thumb : null,
    hdUrl: p.photo?.full && p.photo.full.startsWith('https://misionmascota.org/') ? p.photo.full : null,
    ph: null, contact: null,
    url: `https://misionmascota.org/mascota/ficha/${p.id}`,
    v: p.status === 'reunited' ? 2 : 1, // same on every phone, so copies agree without a server
    t: Date.parse(p.dates.posted_at || date) || Date.now(),
    exp: Date.parse(date) + 120 * DAY,
    au: MM_AUTHOR, sig: null,
    hops: 0, src: 'mm', mine: 0, watch: 0, rx: Date.now(),
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJSON(url: string, signal?: AbortSignal): Promise<any> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
    if (res.status === 429) {
      await sleep((Number(res.headers.get('Retry-After')) || 20) * 1000);
      continue;
    }
    if (!res.ok) throw new Error(`misionmascota.org respondió ${res.status}`);
    return res.json();
  }
  throw new Error('misionmascota.org: demasiadas consultas, probá en un rato');
}

export interface ImportProgress {
  page: number;
  pages: number;
  added: number;
  updated: number;
}

/** Imports public posts for the area and time window. ~2 s between pages to stay under the API rate limit. */
export async function importMM(
  opts: { days: number; interest: Interest | null },
  onProgress: (p: ImportProgress) => void,
  signal?: AbortSignal,
): Promise<ImportProgress> {
  const from = today(new Date(Date.now() - opts.days * DAY));
  const q = new URLSearchParams({ per_page: '50', date_from: from });
  const i = opts.interest;
  if (i?.lat != null && i.lng != null) {
    q.set('lat', String(i.lat));
    q.set('lng', String(i.lng));
    q.set('radius_km', String(Math.min(500, i.r ?? 50)));
  } else if (i?.state) q.set('province', i.state);

  const prog: ImportProgress = { page: 0, pages: 1, added: 0, updated: 0 };
  for (let page = 1; page <= prog.pages && page <= 40; page++) {
    if (page > 1) await sleep(2100);
    q.set('page', String(page));
    const body = await getJSON(`${MM_API}/pets?${q}`, signal);
    prog.page = page;
    prog.pages = Math.min(40, Number(body?.meta?.last_page) || 1);
    const r = await saveMM((body?.data ?? []) as MMPet[]);
    prog.added += r.added;
    prog.updated += r.updated;
    onProgress({ ...prog });
  }
  void fillPhotos(signal);
  return prog;
}

/** Stores posts; a post already here is only rewritten when it changed. */
export async function saveMM(pets: MMPet[]): Promise<{ added: number; updated: number; ids: string[] }> {
  const d = await db();
  const tx = d.transaction('cases', 'readwrite');
  const linked = linkedImportIds(await tx.store.getAll()); // posts that are a phone case published on the site
  let added = 0;
  let updated = 0;
  const ids: string[] = [];
  const fresh: PetCase[] = [];
  for (const p of pets) {
    const c = fromMM(p);
    if (!c || linked.has(c.id)) continue;
    const e = await tx.store.get(c.id);
    if (!e) {
      await tx.store.put(c);
      fresh.push(c);
      added++;
    } else if (e.v !== c.v || e.photoUrl !== c.photoUrl || e.hdUrl !== c.hdUrl || e.desc !== c.desc || e.colors.join() !== c.colors.join()) {
      await tx.store.put({ ...c, photo: e.photoUrl === c.photoUrl ? e.photo : null, ph: e.photoUrl === c.photoUrl ? e.ph : null, mine: e.mine, watch: e.watch, src: 'mm' });
      updated++;
    } else continue;
    ids.push(c.id);
  }
  await tx.done;
  if (added || updated) changed();
  void countArrivals(fresh, 'import');
  return { added, updated, ids };
}

/**
 * Keeps a small local copy of each post's photo for offline viewing and photo matching.
 * Needs CORS on misionmascota.org/storage; without it the app shows the remote image when online.
 */
export async function fillPhotos(signal?: AbortSignal): Promise<void> {
  // After a CORS failure, wait 3 days before trying again (the server may have been fixed).
  if (Date.now() - (await kvGet('mmPhotoCorsFail', 0)) < 3 * DAY) return;
  const todo = (await (await db()).getAll('cases')).filter((c) => c.au === MM_AUTHOR && !c.photo && c.photoUrl);
  for (const c of todo) {
    if (signal?.aborted) return;
    try {
      const res = await fetch(c.photoUrl!, { mode: 'cors', signal });
      if (!res.ok) continue;
      const { bytes, ph } = await makeThumb(await res.blob());
      const d = await db();
      const cur = await d.get('cases', c.id);
      if (cur && cur.photoUrl === c.photoUrl) await d.put('cases', { ...cur, photo: bytes, ph });
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      await kvSet('mmPhotoCorsFail', Date.now());
      return;
    }
  }
  changed();
}

export interface OnlineMatch {
  score: number;
  reasons: string[];
  pet: MMPet;
}

const COAT_PALETTE = new Set(COLORS.filter((x) => x.code).map((x) => x.hex));

/**
 * The case as the MEIDAM-AR document misionmascota.org's match endpoint takes: only what its engine scores,
 * so traits like the collar or the eyes count there too. No name, text, photos or origin.
 */
export function matchDocument(c: PetCase) {
  const doc = toMeidam(c, 'https://mm-mobile.invalid/'); // origin is dropped below
  const key = c.kind === 'L' ? 'lost_pet' : c.kind === 'F' ? 'found_pet' : 'seen_pet';
  // breed_id is a draft-annex code the site does not take yet: an unknown field could get the document refused.
  const { name, description, photos, breed, breed_id, coat_pattern, coat_color_1, coat_color_2, coat_color_3, ...pet } = doc.pet as Record<string, unknown>;
  void name, description, photos, coat_pattern, breed_id;
  // Orange is in the site's cat palette but not in MEIDAM-AR's: the document would be refused.
  const colors = [coat_color_1, coat_color_2, coat_color_3].filter((h) => COAT_PALETTE.has(h as string));
  const { status, origin, reported_at, ...kase } = (doc as Record<string, Record<string, unknown>>)[key];
  void status, origin, reported_at;
  return {
    meidam_version: doc.meidam_version,
    pet: { ...pet, ...(breed ? { breed: String(breed).slice(0, 80) } : {}), ...Object.fromEntries(colors.map((h, i) => [`coat_color_${i + 1}`, h])) },
    [key]: kase,
  };
}

const SIZE_CODE = ['', 'mini', 'small', 'medium', 'large', 'giant'];
const COAT_CODE = ['hairless', 'short', 'medium', 'long'];

/** The plain-codes query, for a case without province (a MEIDAM-AR document needs one). Only the basic traits. */
function matchQuery(c: PetCase): URLSearchParams {
  const q = new URLSearchParams({
    kind: c.kind === 'L' ? 'lost' : c.kind === 'F' ? 'found' : 'seen',
    species: c.sp === 'D' ? 'dog' : 'cat',
    date: c.date,
    lat: String(c.lat),
    lng: String(c.lng),
  });
  if (c.city) q.set('city', c.city.slice(0, 80));
  if (c.sex !== 'U') q.set('sex', c.sex === 'M' ? 'male' : 'female');
  if (c.size) q.set('size', SIZE_CODE[c.size]);
  if (c.coat != null) q.set('coat_length', COAT_CODE[c.coat]);
  const colors = [...new Set(c.colors.map((h) => COLOR_BY_HEX.get(h)?.code).filter(Boolean))];
  if (colors.length) q.set('coat_colors', colors.join(','));
  if (c.breed) q.set('breed', c.breed.slice(0, 80));
  return q;
}

/** Asks misionmascota.org's engine for matches to one case (online only). */
export async function matchOnline(c: PetCase): Promise<OnlineMatch[]> {
  if (c.lat == null && !c.state) throw new Error('El caso necesita ubicación o provincia');
  const headers = { Accept: 'application/json' };
  const res = c.state
    ? await fetch(`${MM_API}/pets/match`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(matchDocument(c)),
      })
    : await fetch(`${MM_API}/pets/match?${matchQuery(c)}`, { headers });
  if (res.status === 422) throw new Error('Faltan datos: completá al menos 2 de sexo, tamaño, pelo, colores o raza');
  if (res.status === 429) throw new Error('Demasiadas búsquedas. Esperá un minuto');
  if (res.status === 404) throw new Error('La búsqueda de misionmascota.org no está disponible ahora');
  if (!res.ok) throw new Error(`misionmascota.org respondió ${res.status}`);
  const body = await res.json();
  return (body.results ?? []) as OnlineMatch[];
}
