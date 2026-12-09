import { cborEncode } from './codec';
import { digest16, own } from './bytes';
import { sign, verify } from './identity';
import { MAX_HD, MAX_PHOTO } from './image';
import type { GalleryItem, PetCase, YNU } from './types';
import { COLLAR_BY_HEX, EYE_BY_HEX } from './vocab';
import { fromBoxWire, boxTuple, myBoxRecord, type BoxWire } from './box';
import { breedSpecies } from './breeds';
import { MAX_LINKS, validLinks } from './links';

export { MAX_HD, MAX_PHOTO } from './image';
export const MM_AUTHOR = 'misionmascota.org';
export const MAX_HOPS = 8;
export const MAX_OPEN_PER_AUTHOR = 20;
export const MAX_EXTRA = 5; // extra photos per case, besides the main one

const FORMAT = 2;
const MM_ORIGIN = 'https://misionmascota.org/';

/** The signed part of a case, in a fixed order: same bytes on every phone. Photos are in it only as digests. */
export function tuple(c: PetCase): unknown[] {
  return [
    FORMAT, c.id, c.kind, c.st, c.sp, c.name, c.sex, c.size, c.coat, c.pat, c.colors, c.breed, c.desc, c.date,
    c.state, c.city, c.zone, c.lat, c.lng, c.pd, c.photoUrl, c.ph, c.contact, c.url, c.v, c.t, c.exp, c.au,
    c.hdd, c.hdUrl,
  ];
}

/**
 * The gallery record: digests of the extra photos, signed apart from the case so phones on older versions,
 * which re-encode the case tuple field by field, still verify the case. Tied to one case version.
 */
export function galleryTuple(c: Pick<PetCase, 'id' | 'v' | 'au' | 'gal'>): unknown[] {
  return ['g', 1, c.id, c.v, c.au, (c.gal ?? []).map((i) => [i.d, i.hd, i.ph])];
}
export type GalleryWire = [unknown[], Uint8Array];

/**
 * The traits record: MEIDAM-AR pet fields added after the case tuple was frozen (age, neutered, eyes, tail,
 * collar, chapita). Signed apart for the same reason as the gallery, and tied to one case version.
 * The collar colour only goes with a seen case: on a lost or found one it is how the family proves the pet is theirs.
 */
export function traitsTuple(c: Pick<PetCase, 'id' | 'v' | 'au' | 'kind' | 'dob' | 'neu' | 'eyes' | 'eyes2' | 'tail' | 'collar' | 'collarHex' | 'idtag'>): unknown[] {
  return ['x', 1, c.id, c.v, c.au, [
    c.dob ?? null, c.neu ?? null, c.eyes ?? null, c.eyes2 ?? null, c.tail ?? null, c.collar ?? null,
    c.kind === 'S' ? c.collarHex ?? null : null, c.idtag ?? null,
  ]];
}
export type TraitsWire = [unknown[], Uint8Array];
const hasTraits = (c: PetCase) => (traitsTuple(c)[5] as unknown[]).some((x) => x != null);

/**
 * The breed record: the author's breed_id (breeds.ts code), signed apart from the case and the traits so phones
 * whose traits check wants exactly eight fields keep them. Tied to one case version.
 */
export function breedTuple(c: Pick<PetCase, 'id' | 'v' | 'au' | 'bid'>): unknown[] {
  return ['b', 1, c.id, c.v, c.au, [c.bid ?? null]];
}
export type BreedWire = [unknown[], Uint8Array];

/**
 * The foster record (docs/roles.md): on a found case, until when the keeper can foster it and whether it needs a new
 * home should no family turn up. Signed apart like the breed, tied to one case version. Not part of MEIDAM-AR yet.
 */
export function fosterTuple(c: Pick<PetCase, 'id' | 'v' | 'au' | 'kind' | 'keep' | 'adopt'>): unknown[] {
  const f = c.kind === 'F';
  return ['o', 1, c.id, c.v, c.au, [f ? c.keep ?? null : null, f && c.adopt ? 1 : null]];
}
export type FosterWire = [unknown[], Uint8Array];
const hasFoster = (c: Pick<PetCase, 'kind' | 'keep' | 'adopt'>) => c.kind === 'F' && (c.keep != null || !!c.adopt);

/**
 * The links record (links.ts): posts about this case on other platforms, each in clean form. Any kind of case.
 * Signed apart like the foster, tied to one case version. Not part of MEIDAM-AR yet.
 */
export function linksTuple(c: Pick<PetCase, 'id' | 'v' | 'au' | 'links'>): unknown[] {
  return ['l', 1, c.id, c.v, c.au, c.links ?? []];
}
export type LinksWire = [unknown[], Uint8Array];

// [tuple, signature, hops, thumbnail, hd photo, gallery record?, box record?, traits record?, breed record?, foster
// record?, links record?]. Older phones read the first five (or six to ten) and ignore the rest; a missing record
// before a present one is null.
export type Wire =
  | [unknown[], Uint8Array | null, number, Uint8Array | null, Uint8Array | null]
  | [unknown[], Uint8Array | null, number, Uint8Array | null, Uint8Array | null, GalleryWire | null]
  | [unknown[], Uint8Array | null, number, Uint8Array | null, Uint8Array | null, GalleryWire | null, BoxWire | null]
  | [unknown[], Uint8Array | null, number, Uint8Array | null, Uint8Array | null, GalleryWire | null, BoxWire | null, TraitsWire]
  | [unknown[], Uint8Array | null, number, Uint8Array | null, Uint8Array | null, GalleryWire | null, BoxWire | null, TraitsWire | null, BreedWire]
  | [unknown[], Uint8Array | null, number, Uint8Array | null, Uint8Array | null, GalleryWire | null, BoxWire | null, TraitsWire | null, BreedWire | null, FosterWire]
  | [unknown[], Uint8Array | null, number, Uint8Array | null, Uint8Array | null, GalleryWire | null, BoxWire | null, TraitsWire | null, BreedWire | null, FosterWire | null, LinksWire];

/**
 * photo: send the thumbnail; hd: send the HD photo (direct connection only).
 * Photos of misionmascota.org posts never travel: a peer could swap them, and only the site's own image may be shown.
 */
export function toWire(c: PetCase, opts: { photo?: boolean; hd?: boolean } = {}): Wire {
  const own = c.au !== MM_AUTHOR;
  const w: Wire = [tuple(c), c.sig, c.hops, opts.photo !== false && own ? c.photo : null, opts.hd && own ? c.hd : null];
  const gal: GalleryWire | null = own && c.gal?.length && c.gsig ? [galleryTuple(c), c.gsig] : null;
  const box: BoxWire | null = own && c.bx && c.bsig ? [boxTuple(c.au, c.bx), c.bsig] : null;
  const traits: TraitsWire | null = own && c.xsig && hasTraits(c) ? [traitsTuple(c), c.xsig] : null;
  const breed: BreedWire | null = own && c.rsig && c.bid != null ? [breedTuple(c), c.rsig] : null;
  const foster: FosterWire | null = own && c.osig && hasFoster(c) ? [fosterTuple(c), c.osig] : null;
  const links: LinksWire | null = own && c.lsig && c.links?.length ? [linksTuple(c), c.lsig] : null;
  // Up to the last record present; the ones before it that are missing go as null.
  const recs = [gal, box, traits, breed, foster, links];
  let n = recs.length;
  while (n && recs[n - 1] == null) n--;
  return [...w, ...recs.slice(0, n)] as Wire;
}

export const photoDigest = digest16;

export async function signCase(c: PetCase): Promise<PetCase> {
  const signed = {
    ...c,
    pd: c.photo ? await photoDigest(c.photo) : null,
    hdd: c.hd ? await photoDigest(c.hd) : null,
    gal: c.gal?.length ? c.gal.slice(0, MAX_EXTRA) : null,
  };
  if (signed.kind !== 'S') signed.collarHex = null;
  if (signed.kind !== 'F') (signed.keep = null), (signed.adopt = null);
  signed.links = c.links?.length ? c.links.slice(0, MAX_LINKS) : null;
  const gsig = signed.gal ? await sign(cborEncode(galleryTuple(signed))) : null;
  const xsig = hasTraits(signed) ? await sign(cborEncode(traitsTuple(signed))) : null;
  if (breedSpecies(signed.bid) !== signed.sp) signed.bid = null;
  const rsig = signed.bid != null ? await sign(cborEncode(breedTuple(signed))) : null;
  const osig = hasFoster(signed) ? await sign(cborEncode(fosterTuple(signed))) : null;
  const lsig = signed.links ? await sign(cborEncode(linksTuple(signed))) : null;
  const { bx, bsig } = await myBoxRecord();
  return { ...signed, gsig, xsig, rsig, osig, lsig, bx, bsig, sig: await sign(cborEncode(tuple(signed))) };
}

/** Checks a gallery record against its (already verified) case. Returns null if it does not belong or is not signed. */
export async function fromGalleryWire(w: unknown, c: Pick<PetCase, 'id' | 'v' | 'au'>): Promise<{ gal: GalleryItem[]; gsig: Uint8Array } | null> {
  if (!Array.isArray(w) || !Array.isArray(w[0]) || !(w[1] instanceof Uint8Array)) return null;
  const [t, sig] = w as GalleryWire;
  if (t.length !== 6 || t[0] !== 'g' || t[1] !== 1 || t[2] !== c.id || t[3] !== c.v || t[4] !== c.au) return null;
  const items = t[5];
  if (!Array.isArray(items) || !items.length || items.length > MAX_EXTRA) return null;
  const gal: GalleryItem[] = [];
  for (const it of items) {
    if (!Array.isArray(it) || it.length !== 3) return null;
    const d = digest(it[0]), hd = digest(it[1]);
    if (!d || hd === undefined || typeof it[2] !== 'string' || !/^[0-9a-f]{16}$/.test(it[2])) return null;
    gal.push({ d, hd, ph: it[2] });
  }
  if (!(await verify(c.au, own(sig), cborEncode(t)))) return null;
  return { gal, gsig: own(sig) };
}

const TRAIT_KEYS = ['dob', 'neu', 'eyes', 'eyes2', 'tail', 'collar', 'collarHex', 'idtag'] as const;
type Traits = Pick<PetCase, (typeof TRAIT_KEYS)[number]>;
export const NO_TRAITS: Required<Traits> = { dob: null, neu: null, eyes: null, eyes2: null, tail: null, collar: null, collarHex: null, idtag: null };

export const traitsOf = (c: Partial<Traits>): Required<Traits> =>
  Object.fromEntries(TRAIT_KEYS.map((k) => [k, c[k] ?? null])) as Required<Traits>;

/** Checks a traits record against its (already verified) case. Returns null if it does not belong, is malformed or is not signed. */
export async function fromTraitsWire(w: unknown, c: Pick<PetCase, 'id' | 'v' | 'au' | 'kind'>): Promise<(Traits & { xsig: Uint8Array }) | null> {
  if (!Array.isArray(w) || !Array.isArray(w[0]) || !(w[1] instanceof Uint8Array)) return null;
  const [t, sig] = w as TraitsWire;
  if (t.length !== 6 || t[0] !== 'x' || t[1] !== 1 || t[2] !== c.id || t[3] !== c.v || t[4] !== c.au) return null;
  const f = t[5];
  if (!Array.isArray(f) || f.length !== TRAIT_KEYS.length) return null;
  const [dob, neu, eyes, eyes2, tail, collar, collarHex, idtag] = f;
  const ynu = (x: unknown) => x === null || x === 'Y' || x === 'N' || x === 'U';
  const ok =
    (dob === null || (typeof dob === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dob))) &&
    ynu(neu) && ynu(collar) && ynu(idtag) &&
    (eyes === null || EYE_BY_HEX.has(eyes as string)) && (eyes2 === null || EYE_BY_HEX.has(eyes2 as string)) &&
    (tail === null || tail === 0 || tail === 1) &&
    (collarHex === null || (c.kind === 'S' && COLLAR_BY_HEX.has(collarHex as string)));
  if (!ok || !f.some((x) => x != null)) return null;
  if (!(await verify(c.au, own(sig), cborEncode(t)))) return null;
  return {
    dob: dob as string | null, neu: neu as YNU | null, eyes: eyes as string | null, eyes2: eyes2 as string | null,
    tail: tail as 0 | 1 | null, collar: collar as YNU | null, collarHex: collarHex as string | null, idtag: idtag as YNU | null,
    xsig: own(sig),
  };
}

/** Checks a breed record against its (already verified) case: a code of the case's species, signed for this version. */
export async function fromBreedWire(w: unknown, c: Pick<PetCase, 'id' | 'v' | 'au' | 'sp'>): Promise<{ bid: number; rsig: Uint8Array } | null> {
  if (!Array.isArray(w) || !Array.isArray(w[0]) || !(w[1] instanceof Uint8Array)) return null;
  const [t, sig] = w as BreedWire;
  if (t.length !== 6 || t[0] !== 'b' || t[1] !== 1 || t[2] !== c.id || t[3] !== c.v || t[4] !== c.au) return null;
  const f = t[5];
  if (!Array.isArray(f) || f.length !== 1 || breedSpecies(f[0]) !== c.sp) return null;
  if (!(await verify(c.au, own(sig), cborEncode(t)))) return null;
  return { bid: f[0] as number, rsig: own(sig) };
}

/** Checks a foster record against its (already verified) case: a found case, a date and/or the adoption flag, signed for this version. */
export async function fromFosterWire(w: unknown, c: Pick<PetCase, 'id' | 'v' | 'au' | 'kind'>): Promise<{ keep: string | null; adopt: 1 | null; osig: Uint8Array } | null> {
  if (c.kind !== 'F' || !Array.isArray(w) || !Array.isArray(w[0]) || !(w[1] instanceof Uint8Array)) return null;
  const [t, sig] = w as FosterWire;
  if (t.length !== 6 || t[0] !== 'o' || t[1] !== 1 || t[2] !== c.id || t[3] !== c.v || t[4] !== c.au) return null;
  const f = t[5];
  if (!Array.isArray(f) || f.length !== 2) return null;
  const [keep, adopt] = f;
  if (!(keep === null || (typeof keep === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(keep))) || !(adopt === null || adopt === 1)) return null;
  if (keep === null && adopt === null) return null;
  if (!(await verify(c.au, own(sig), cborEncode(t)))) return null;
  return { keep, adopt, osig: own(sig) };
}

/** Checks a links record against its (already verified) case: clean links, none twice, signed for this version. */
export async function fromLinksWire(w: unknown, c: Pick<PetCase, 'id' | 'v' | 'au'>): Promise<{ links: string[]; lsig: Uint8Array } | null> {
  if (!Array.isArray(w) || !Array.isArray(w[0]) || !(w[1] instanceof Uint8Array)) return null;
  const [t, sig] = w as LinksWire;
  if (t.length !== 6 || t[0] !== 'l' || t[1] !== 1 || t[2] !== c.id || t[3] !== c.v || t[4] !== c.au) return null;
  if (!validLinks(t[5])) return null;
  if (!(await verify(c.au, own(sig), cborEncode(t)))) return null;
  return { links: [...t[5]], lsig: own(sig) };
}

const str = (x: unknown, max: number) => (x === null || (typeof x === 'string' && x.length <= max) ? x : undefined);
const num = (x: unknown, lo: number, hi: number) =>
  x === null || (typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi) ? x : undefined;
const https = (x: unknown) => (x === null || (typeof x === 'string' && /^https:\/\/\S{1,300}$/.test(x)) ? x : undefined);
const digest = (x: unknown) => (x === null ? null : x instanceof Uint8Array && x.length === 16 ? own(x) : undefined);
const bytes = (x: unknown, max: number) => (x == null ? null : x instanceof Uint8Array && x.length <= max ? own(x) : undefined);

/** Rebuilds a case from the wire, checks every field and the signature. Returns null if anything is off. */
export async function fromWire(w: unknown): Promise<PetCase | null> {
  if (!Array.isArray(w) || !Array.isArray(w[0])) return null;
  const [t, rawSig, hops, rawPhoto, rawHd, rawGal, rawBox, rawTraits, rawBreed, rawFoster, rawLinks] = w as unknown[] as [unknown[], ...unknown[]];
  if (t[0] !== FORMAT || t.length !== 30) return null;
  const [, id, kind, st, sp, name, sex, size, coat, pat, colors, breed, desc, date, state, city, zone, lat, lng,
    pd, photoUrl, ph, contact, url, v, tm, exp, au, hdd, hdUrl] = t;
  const c = {
    id: str(id, 40), kind: ['L', 'F', 'S'].includes(kind as string) ? kind : undefined,
    st: ['A', 'R', 'E', 'I'].includes(st as string) ? st : undefined, sp: sp === 'D' || sp === 'C' ? sp : undefined,
    name: str(name, 100), sex: ['M', 'F', 'U'].includes(sex as string) ? sex : undefined,
    size: num(size, 1, 5), coat: num(coat, 0, 3), pat: str(pat, 1),
    colors: Array.isArray(colors) && colors.length <= 3 && colors.every((x) => /^#[0-9A-F]{6}$/.test(x)) ? colors : undefined,
    breed: str(breed, 80), desc: str(desc, 2000),
    date: typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined,
    state: str(state, 60), city: str(city, 60), zone: str(zone, 80),
    lat: num(lat, -90, 90), lng: num(lng, -180, 180),
    pd: digest(pd), photo: bytes(rawPhoto, MAX_PHOTO), photoUrl: https(photoUrl),
    hdd: digest(hdd), hd: bytes(rawHd, MAX_HD), hdUrl: https(hdUrl),
    ph: ph === null || (typeof ph === 'string' && /^[0-9a-f]{16}$/.test(ph)) ? ph : undefined,
    contact: str(contact, 200), url: https(url),
    v: num(v, 0, 1e9), t: num(tm, 0, 1e14), exp: num(exp, 0, 1e14), au: str(au, 64),
    sig: rawSig === null ? null : rawSig instanceof Uint8Array ? own(rawSig) : undefined,
    hops: num(hops, 0, 99),
  } as Record<string, unknown>;
  if (Object.values(c).some((x) => x === undefined) || !c.id || !c.au) return null;
  const pc = c as unknown as PetCase;

  if (pc.au === MM_AUTHOR) {
    // Unsigned copy of a public misionmascota.org post: only accept the shape that post has.
    const m = /^mm:(\d{1,10})$/.exec(pc.id);
    if (!m || pc.url !== `${MM_ORIGIN}mascota/ficha/${m[1]}`) return null;
    if ((pc.photoUrl && !pc.photoUrl.startsWith(MM_ORIGIN)) || (pc.hdUrl && !pc.hdUrl.startsWith(MM_ORIGIN))) return null;
    if (pc.contact || pc.pd || pc.hdd) return null;
    pc.photo = pc.hd = null;
    pc.ph = null; // recomputed here from the site's own photo, never taken from a peer
  } else {
    if (!pc.sig || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(pc.id)) return null;
    if (!(await verify(pc.au, pc.sig, cborEncode(t)))) return null;
    // A photo whose bytes do not match the signed digest is dropped; the case itself is still good.
    if (pc.photo && !(pc.pd && sameBytes(await photoDigest(pc.photo), pc.pd))) pc.photo = null;
    if (pc.hd && !(pc.hdd && sameBytes(await photoDigest(pc.hd), pc.hdd))) pc.hd = null;
    // A bad gallery record is dropped on its own; the case is still good.
    const g = rawGal == null ? null : await fromGalleryWire(rawGal, pc);
    pc.gal = g?.gal ?? null;
    pc.gsig = g?.gsig ?? null;
    // Same for the box record: without it the case just cannot receive knocks.
    const b = rawBox == null ? null : await fromBoxWire(rawBox, pc.au);
    pc.bx = b?.bx ?? null;
    pc.bsig = b?.bsig ?? null;
    // And for the traits record: without it the case is compared on its other traits.
    const x = rawTraits == null ? null : await fromTraitsWire(rawTraits, pc);
    Object.assign(pc, x ?? { ...NO_TRAITS, xsig: null });
    // And for the breed record: without it the breed is read from the free text, unsigned.
    const r = rawBreed == null ? null : await fromBreedWire(rawBreed, pc);
    pc.bid = r?.bid ?? null;
    pc.rsig = r?.rsig ?? null;
    // And for the foster record: without it the case just shows no foster date nor adoption flag.
    const o = rawFoster == null ? null : await fromFosterWire(rawFoster, pc);
    pc.keep = o?.keep ?? null;
    pc.adopt = o?.adopt ?? null;
    pc.osig = o?.osig ?? null;
    // And for the links record: without it the case just shows no links to other platforms.
    const l = rawLinks == null ? null : await fromLinksWire(rawLinks, pc);
    pc.links = l?.links ?? null;
    pc.lsig = l?.lsig ?? null;
  }
  return { ...pc, hops: pc.hops + 1, src: 'peer', mine: 0, watch: 0, rx: Date.now() };
}

export const sameBytes = (a: Uint8Array | null, b: Uint8Array | null) =>
  !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);

type Keyed = Pick<PetCase, 'id' | 'v' | 'au'>;

/** Key in the Bloom filter: version plus what this phone holds (p = thumbnail, h = HD, g = gallery record). */
export function haveKey(c: Keyed & { photo: unknown; hd?: unknown; gal?: unknown[] | null }): string {
  const own = c.au !== MM_AUTHOR;
  return `${c.id}@${c.v}${own && c.photo ? 'p' : ''}${own && c.hd ? 'h' : ''}${own && c.gal?.length ? 'g' : ''}`;
}

/** True if the peer's filter says it already holds this version with at least these parts. */
export function peerHas(has: (key: string) => boolean, c: Keyed, photo: boolean, hd: boolean, gal = false): boolean {
  const one = [true], any = [false, true];
  for (const p of photo ? one : any) {
    for (const h of hd ? one : any) {
      for (const g of gal ? one : any) if (has(haveKey({ ...c, photo: p, hd: h, gal: g ? [1] : null }))) return true;
    }
  }
  return false;
}
