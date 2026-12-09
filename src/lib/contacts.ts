import { sha256 } from '@noble/hashes/sha2.js';
import { kvGet, kvSet } from './db';
import { fromB64url } from './bytes';

/**
 * My contacts (docs/trust.md): a name I give to a key, whether I trust it, and how sure I am who is behind it.
 * Local only. Nothing here travels: a name is mine, so nobody can pose as one of my contacts by picking a name.
 * Travels in the backup file and nowhere else. Blocking stays in the blocked list (knocks.ts); a contact only adds to it.
 *
 * Validation, weakest to strongest:
 *  - named: I typed a name. Proves nothing about who holds the key.
 *  - met: the key passed the signed handshake in a live sync with this phone (provenance.ts).
 *  - verified: we compared the verification code face to face.
 * A name never implies trust: trust is its own switch, and only trusted contacts will seed trust later (phase 4).
 */
export interface Contact {
  name: string;
  trust: 0 | 1; // 1: "confío"
  met?: number; // last live sync where this key proved itself
  verified?: number; // when I confirmed the verification code
  note: string; // private
  t: number; // last change by me (backup merge: newer wins)
}
export type Contacts = Record<string, Contact>;
export type Level = 'verified' | 'met' | 'named';

export const NAME_MAX = 40;
export const NOTE_MAX = 2000;
export const MAX_CONTACTS = 1000;

export const LEVEL_LABEL: Record<Level, string> = { verified: 'Verificado', met: 'Visto en persona', named: 'Nombrado' };
export const LEVEL_HELP: Record<Level, string> = {
  verified: 'Compararon el código de verificación cara a cara.',
  met: 'Compartió casos con este teléfono en persona y probó que es esta clave. No confirma quién es: para eso, comparen el código.',
  named: 'Le pusiste un nombre, pero eso no prueba quién está detrás de esta clave.',
};

export const loadContacts = () => kvGet<Contacts>('contacts', {});
export const saveContacts = (c: Contacts) => kvSet('contacts', JSON.parse(JSON.stringify(c)));

const PK = /^[A-Za-z0-9_-]{43}$/;
const isEmpty = (c: Contact) => !c.name && !c.trust && !c.met && !c.verified && !c.note;

export function levelOf(c: Contact | undefined): Level | null {
  if (!c) return null;
  if (c.verified) return 'verified';
  if (c.met) return 'met';
  return c.name ? 'named' : null;
}

/**
 * 16 digits from SHA-256 of the raw public key, in groups of four (~53 bits): read aloud and compared whole to be sure
 * two phones talk about the same key. The 6-character prefix shown before is cheap to imitate; this is not.
 */
export function verifyCode(pk: string): string {
  let n = 0n;
  for (const b of sha256(fromB64url(pk)).subarray(0, 8)) n = (n << 8n) | BigInt(b);
  return (n % 10n ** 16n).toString().padStart(16, '0').replace(/(\d{4})(?=\d)/g, '$1 ');
}

const codes = new Map<string, string>();
/** First two groups, to tell unnamed keys apart in lists. Not enough to verify anyone. */
export function shortCode(pk: string): string {
  let c = codes.get(pk);
  if (!c) {
    c = PK.test(pk) ? verifyCode(pk).slice(0, 9) : pk.slice(0, 6);
    codes.set(pk, c);
  }
  return c;
}

/** How a key shows: my name for it, or "Persona 4821 0937". */
export const nameOf = (pk: string, all: Contacts) => all[pk]?.name || `Persona ${shortCode(pk)}`;

/** Applies a change to one contact. Drops it when nothing is left; keeps at most MAX_CONTACTS. */
export function withContact(all: Contacts, pk: string, patch: Partial<Omit<Contact, 't'>>, now = Date.now()): Contacts {
  const e: Contact = all[pk] ?? { name: '', trust: 0, note: '', t: now };
  const next: Contact = { ...e, ...patch, t: now };
  next.name = next.name.trim().slice(0, NAME_MAX);
  next.note = next.note.slice(0, NOTE_MAX);
  const out = { ...all };
  if (isEmpty(next)) delete out[pk];
  else out[pk] = next;
  return capContacts(out);
}

/** Over the cap, forget first the keys I only met (no name, no trust, no note), oldest first; then the oldest changed. */
export function capContacts(all: Contacts): Contacts {
  const list = Object.entries(all);
  if (list.length <= MAX_CONTACTS) return all;
  const bare = (c: Contact) => !c.name && !c.trust && !c.note && !c.verified;
  list.sort(([, a], [, b]) => +bare(b) - +bare(a) || a.t - b.t);
  return Object.fromEntries(list.slice(list.length - MAX_CONTACTS));
}

/** One entry from an untrusted source (a backup file), or null. */
export function cleanContact(x: unknown): Contact | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
  const c: Contact = {
    name: typeof o.name === 'string' ? o.name.trim().slice(0, NAME_MAX) : '',
    trust: o.trust === 1 ? 1 : 0,
    note: typeof o.note === 'string' ? o.note.slice(0, NOTE_MAX) : '',
    t: num(o.t) ?? 0,
  };
  const met = num(o.met), verified = num(o.verified);
  if (met) c.met = met;
  if (verified) c.verified = verified;
  return isEmpty(c) ? null : c;
}

/** Merges a backup's contacts into mine: per key, the newer change stays. */
export function mergeContacts(mine: Contacts, theirs: unknown): Contacts {
  const out = { ...mine };
  if (!theirs || typeof theirs !== 'object') return out;
  for (const [pk, x] of Object.entries(theirs as Record<string, unknown>)) {
    const c = PK.test(pk) ? cleanContact(x) : null;
    if (c && (!out[pk] || out[pk].t < c.t)) out[pk] = c;
  }
  return capContacts(out);
}
