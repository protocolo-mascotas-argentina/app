import { cborEncode } from './codec';
import { db, kvGet, kvSet } from './db';
import { own } from './bytes';
import { identity, sign, verify } from './identity';
import type { Contacts } from './contacts';

/**
 * Meeting receipts (docs/trust.md, phase 4). After a live sync where both phones proved their keys (provenance.ts),
 * each signs one for the other: "I, signer, met subject in this ISO week". The subject keeps the receipts others signed
 * for it and attaches some to its own cases, only on a direct link or in a case file (never QR: too big). Nobody else
 * gossips them: they travel as the subject's bundle, beside the subject's cases, and carriers keep the newest bundle of
 * each author they hold cases of.
 *
 * A receipt says only that two phones met. What counts on my phone is who signed it: someone I met in person myself, or
 * a contact I trust (contacts.ts). A farm of keys vouching for each other counts for nothing until one of them meets me.
 */
export type Receipt = { signer: string; subject: string; week: string };
export type ReceiptWire = [unknown[], Uint8Array];
/** One author's receipts, as carried: [subject, receipts]. Phase 5 adds attestations after them. */
export type Bundle = [string, ReceiptWire[]];

export const MAX_KEPT = 200; // receipts about me I keep
export const MAX_SENT = 16; // receipts I attach to my bundle
export const MAX_WEEKS = 52; // older ones neither travel nor count
export const MAX_BUNDLES = 2000; // authors whose bundle a carrier keeps
const PK = /^[A-Za-z0-9_-]{43}$/;
const WEEK = /^\d{4}-W\d{2}$/;

/** ISO 8601 week of a time, "2026-W50" (weeks start on Monday; week 1 holds the year's first Thursday). */
export function isoWeek(ms: number): string {
  const d = new Date(ms);
  const thu = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 3 - ((d.getUTCDay() + 6) % 7)));
  const y = thu.getUTCFullYear();
  const week = Math.floor((thu.getTime() - Date.UTC(y, 0, 1)) / 604_800_000) + 1;
  return `${y}-W${String(week).padStart(2, '0')}`;
}

/** Whole weeks between two ISO weeks, by their Thursdays; negative if `week` is after `now`. */
export function weeksAgo(week: string, nowMs: number): number {
  const m = /^(\d{4})-W(\d{2})$/.exec(week);
  if (!m) return Infinity;
  const jan4 = Date.UTC(+m[1], 0, 4);
  const thu = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * 86_400_000 + 3 * 86_400_000 + (+m[2] - 1) * 604_800_000;
  const d = new Date(nowMs);
  const nowThu = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 3);
  return Math.round((nowThu - thu) / 604_800_000);
}

export const receiptTuple = (r: Receipt): unknown[] => ['m', 1, r.signer, r.subject, r.week];

/** My receipt for a peer whose key just proved itself. */
export async function makeReceipt(subject: string, now = Date.now()): Promise<ReceiptWire> {
  const { pk } = await identity();
  const t = receiptTuple({ signer: pk, subject, week: isoWeek(now) });
  return [t, await sign(cborEncode(t))];
}

/** A receipt, or null if shape or signature is off, or it is from the future or too old. */
export async function readReceipt(w: unknown, now = Date.now()): Promise<Receipt | null> {
  if (!Array.isArray(w) || !Array.isArray(w[0]) || !(w[1] instanceof Uint8Array) || w[1].length !== 64) return null;
  const t = w[0];
  if (t.length !== 5 || t[0] !== 'm' || t[1] !== 1) return null;
  const [, , signer, subject, week] = t;
  if (typeof signer !== 'string' || !PK.test(signer) || typeof subject !== 'string' || !PK.test(subject) || signer === subject) return null;
  if (typeof week !== 'string' || !WEEK.test(week)) return null;
  const ago = weeksAgo(week, now);
  if (ago < -1 || ago > MAX_WEEKS) return null;
  if (!(await verify(signer, own(w[1]), cborEncode(t)))) return null;
  return { signer, subject, week };
}

// ── receipts about me ────────────────────────────────────────

export const loadMine = () => kvGet<Record<string, ReceiptWire>>('receipts', {});

/**
 * Keeps a receipt the peer signed for me in this sync: it must name me, come from the key that just proved itself,
 * and be from this week (or the last, for a sync around midnight on Sunday). One per signer, the newest.
 */
export async function acceptReceipt(w: unknown, peer: string, me: string, now = Date.now()): Promise<boolean> {
  const r = await readReceipt(w, now);
  if (!r || r.signer !== peer || r.subject !== me || weeksAgo(r.week, now) > 1) return false;
  const all = await loadMine();
  const e = all[peer] ? await readReceipt(all[peer], now) : null;
  if (e && e.week >= r.week) return false;
  all[peer] = [(w as ReceiptWire)[0], own((w as ReceiptWire)[1])];
  await kvSet('receipts', pruneMine(all, now));
  return true;
}

/** Newest first; at most MAX_KEPT, none past MAX_WEEKS. */
export function pruneMine(all: Record<string, ReceiptWire>, now = Date.now()): Record<string, ReceiptWire> {
  const ok = Object.entries(all).filter(([, w]) => weeksAgo(String(w[0][4]), now) <= MAX_WEEKS);
  return Object.fromEntries(ok.sort((a, b) => String(b[1][0][4]).localeCompare(String(a[1][0][4]))).slice(0, MAX_KEPT));
}

/** My bundle: the newest receipts about me. */
export async function myBundle(now = Date.now()): Promise<Bundle | null> {
  const { pk } = await identity();
  const list = Object.values(pruneMine(await loadMine(), now)).slice(0, MAX_SENT);
  return list.length ? [pk, list] : null;
}

// ── other authors' bundles (carried) ─────────────────────────

/** Per author: their receipts as last received, and the newest week in them (to keep the fresher bundle). */
export interface Kept {
  r: ReceiptWire[];
  w: string;
}

export const loadBundles = () => kvGet<Record<string, Kept>>('bundles', {});

/** The checked receipts of a bundle, or null. Only receipts about its subject, one per signer. */
export async function readBundle(b: unknown, now = Date.now()): Promise<{ subject: string; list: Receipt[]; wires: ReceiptWire[] } | null> {
  if (!Array.isArray(b) || typeof b[0] !== 'string' || !PK.test(b[0]) || !Array.isArray(b[1])) return null;
  const subject = b[0];
  const seen = new Set<string>();
  const list: Receipt[] = [];
  const wires: ReceiptWire[] = [];
  for (const w of b[1].slice(0, MAX_SENT)) {
    const r = await readReceipt(w, now);
    if (!r || r.subject !== subject || seen.has(r.signer)) continue;
    seen.add(r.signer);
    list.push(r);
    wires.push([(w as ReceiptWire)[0], own((w as ReceiptWire)[1])]);
  }
  return list.length ? { subject, list, wires } : null;
}

/**
 * Keeps the bundles of authors this phone holds cases of (the bundle travels with their cases, nowhere else), the
 * fresher one per author. Run after the cases of the same message or file are stored.
 */
export async function applyBundles(bundles: unknown, me: string, now = Date.now()): Promise<number> {
  if (!Array.isArray(bundles) || !bundles.length) return 0;
  const d = await db();
  const kept = await loadBundles();
  let n = 0;
  for (const b of bundles.slice(0, 500)) {
    const x = await readBundle(b, now);
    if (!x || x.subject === me) continue;
    if (!(await d.getKeyFromIndex('cases', 'au', x.subject))) continue;
    const week = x.list.reduce((m, r) => (r.week > m ? r.week : m), '');
    if (kept[x.subject] && kept[x.subject].w >= week && kept[x.subject].r.length >= x.wires.length) continue;
    kept[x.subject] = { r: x.wires, w: week };
    n++;
  }
  if (n) await kvSet('bundles', capBundles(kept));
  return n;
}

export function capBundles(all: Record<string, Kept>): Record<string, Kept> {
  const list = Object.entries(all);
  if (list.length <= MAX_BUNDLES) return all;
  return Object.fromEntries(list.sort((a, b) => b[1].w.localeCompare(a[1].w)).slice(0, MAX_BUNDLES));
}

/** Drops bundles of authors whose cases are all gone. Runs at start. */
export async function gcBundles(authors: Set<string>): Promise<void> {
  const all = await loadBundles();
  const keep = Object.fromEntries(Object.entries(all).filter(([au]) => authors.has(au)));
  if (Object.keys(keep).length !== Object.keys(all).length) await kvSet('bundles', keep);
}

/** Bundles to send beside these authors' cases: mine for my cases, the kept one for others. */
export async function bundlesFor(authors: Iterable<string>, now = Date.now()): Promise<Bundle[]> {
  const { pk } = await identity();
  const kept = await loadBundles();
  const out: Bundle[] = [];
  for (const au of new Set(authors)) {
    if (au === pk) {
      const mine = await myBundle(now);
      if (mine) out.push(mine);
    } else if (kept[au]) out.push([au, kept[au].r]);
  }
  return out;
}

// ── counting ─────────────────────────────────────────────────

/**
 * Who vouches for a key, as far as this phone can tell: the signers of its receipts that I met in person or trust,
 * and apart, those misionmascota.org vouches for (a valid site attestation on this phone: attest.ts). Everyone else's
 * receipts are left out, so a ring of keys vouching for each other adds nothing.
 */
export async function knownBy(subject: string, contacts: Contacts, me: string, now = Date.now(), attested: (pk: string) => Promise<boolean> = async () => false): Promise<{ known: string[]; attested: string[] }> {
  const out = { known: [] as string[], attested: [] as string[] };
  const kept = (await loadBundles())[subject];
  if (!kept) return out;
  const x = await readBundle([subject, kept.r], now);
  if (!x) return out;
  for (const s of x.list.map((r) => r.signer)) {
    if (s === me) continue;
    if (contacts[s]?.met || contacts[s]?.trust) out.known.push(s);
    else if (await attested(s)) out.attested.push(s);
  }
  return out;
}

/** A backup's receipts about me into mine: per signer, the newer week stays; each is checked again. */
export async function mergeMine(mine: Record<string, ReceiptWire>, theirs: unknown, me: string, now = Date.now()): Promise<Record<string, ReceiptWire>> {
  const out = { ...mine };
  if (theirs && typeof theirs === 'object') {
    for (const w of Object.values(theirs as Record<string, unknown>)) {
      const r = await readReceipt(w, now);
      if (!r || r.subject !== me) continue;
      const e = out[r.signer];
      if (!e || String(e[0][4]) < r.week) out[r.signer] = [(w as ReceiptWire)[0], own((w as ReceiptWire)[1])];
    }
  }
  return pruneMine(out, now);
}
