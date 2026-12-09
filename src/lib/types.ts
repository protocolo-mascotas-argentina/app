/**
 * Codes follow MEIDAM-AR 0.3.0 (https://misionmascota.org/desarrolladores/estandar)
 * so a case can be exported to, or imported from, any MEIDAM platform.
 */
export type Kind = 'L' | 'F' | 'S'; // lost_pet, found_pet, seen_pet
export type Status = 'A' | 'R' | 'E' | 'I'; // activo, reunido, expirado, desistido
export type Species = 'D' | 'C';
export type Sex = 'M' | 'F' | 'U';
export type Source = 'me' | 'peer' | 'mm';
/** How a case first reached this phone (provenance.ts): a live sync with a proven key, a signed file, or neither. */
export type ViaKind = 'peer' | 'file' | 'anon';
export interface Via {
  s: string; // session id
  p: string | null; // the peer's key, when proven
  k: ViaKind;
}
export type YNU = 'Y' | 'N' | 'U'; // sí, no, sin determinar

export interface PetCase {
  id: string; // ULID for cases made on a phone, "mm:<id>" for misionmascota.org posts
  kind: Kind;
  st: Status;
  sp: Species;
  name: string | null;
  sex: Sex;
  size: number | null; // 1 mini .. 5 gigante
  coat: number | null; // 0 sin pelo .. 3 largo
  pat: string | null; // coat_pattern code
  colors: string[]; // coat palette hex, main first, max 3
  breed: string | null;
  desc: string | null;
  date: string; // YYYY-MM-DD: lost_at / found_at / seen_at
  state: string | null; // province, MEIDAM spelling
  city: string | null;
  zone: string | null;
  lat: number | null; // 3 decimals (~100 m), never more
  lng: number | null;
  photo: Uint8Array | null; // small WebP/JPEG thumbnail, travels outside the signature
  pd: Uint8Array | null; // first 16 bytes of SHA-256(photo): signed, so the photo can be left out and still checked
  hd: Uint8Array | null; // high-quality photo (≤1280 px), travels only over a direct connection
  hdd: Uint8Array | null; // signed digest of hd, like pd
  photoUrl: string | null; // remote thumbnail, shown when online
  hdUrl: string | null; // remote full-size photo, shown on the case page when online
  ph: string | null; // 64-bit dHash of the photo, hex
  gal?: GalleryItem[] | null; // extra photos (photo 0 stays in photo/hd), bytes in the blobs store
  gsig?: Uint8Array | null; // author's signature over the gallery record (wire.ts galleryTuple), separate from sig
  bx?: Uint8Array | null; // author's X25519 box key, so others can send knocks (box.ts); signed apart from sig
  bsig?: Uint8Array | null; // author's signature over the box record (box.ts boxTuple)
  // Traits record (MEIDAM-AR pet fields the matching engine scores), signed apart from sig, like the gallery:
  dob?: string | null; // date_of_birth YYYY-MM-DD, approximate (is_exact_dob false)
  neu?: YNU | null; // is_neutered
  eyes?: string | null; // eyes_color, eye palette hex
  eyes2?: string | null; // eyes_color_2: the other eye, only with heterochromia
  tail?: 0 | 1 | null; // tail_length: 0 sin cola (cortada), 1 con cola (natural)
  collar?: YNU | null;
  collarHex?: string | null; // collar_color, collar palette hex: seen cases only (on lost/found it proves ownership)
  idtag?: YNU | null; // chapita identificatoria
  xsig?: Uint8Array | null; // author's signature over the traits record (wire.ts traitsTuple)
  bid?: number | null; // breed_id, breeds.ts catalogue code (FCI number for dogs); signed apart from sig, like the traits
  rsig?: Uint8Array | null; // author's signature over the breed record (wire.ts breedTuple)
  // Foster record (docs/roles.md), found cases only, signed apart from sig like the breed:
  keep?: string | null; // the keeper can foster it until this day, YYYY-MM-DD
  adopt?: 1 | null; // needs a new home if no family turns up; only the keeper sets it
  osig?: Uint8Array | null; // author's signature over the foster record (wire.ts fosterTuple)
  // Links record (links.ts): posts about this case on other platforms, clean form, signed apart from sig like the foster:
  links?: string[] | null;
  lsig?: Uint8Array | null; // author's signature over the links record (wire.ts linksTuple)
  contact: string | null; // public contact channels, contact.ts format ("IG @luna · MMN luna22"); travels everywhere
  url: string | null; // public page of the case, if any
  v: number; // version, raised by the author on every change
  t: number; // last change, ms
  exp: number; // expiry, ms
  au: string; // author: Ed25519 public key (base64url) or "misionmascota.org"
  sig: Uint8Array | null;
  // Local only, never signed or trusted from peers:
  hops: number;
  src: Source;
  mine: 0 | 1;
  watch: 0 | 1;
  rx: number; // when this phone got it
  via?: Via; // the exchange that first brought it; set once, never changed by later versions
}

/** One extra photo: digests only. The bytes live in the blobs store, keyed by digest, and may be missing. */
export interface GalleryItem {
  d: Uint8Array; // first 16 bytes of SHA-256(thumbnail)
  hd: Uint8Array | null; // same for the HD copy, if any
  ph: string; // dHash, hex
}

export interface Interest {
  lat?: number;
  lng?: number;
  r?: number; // km
  state?: string;
}

export interface MatchRow {
  a: string; // my case
  b: string; // candidate
  score: number;
  reasons: string[];
  km: number | null;
  days: number;
  at: number;
  seen: 0 | 1;
  no?: 0 | 1; // discarded by me: hidden, never notified, kept while I keep the case
  rank?: number; // score moved by community votes
  up?: number; // community votes "could be", mine included
  down?: number; // community votes "it is not"
  uo?: number; // "could be" votes from other phones: a rise is worth a notice
}

/** A match row worth a notice; voted: because another phone just voted "could be". */
export type Fresh = MatchRow & { voted?: 1 };
