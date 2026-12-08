import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { digest16, toHex } from './bytes';
import type { MatchRow, PetCase } from './types';
import type { Vote } from './votes';
import type { Knock } from './knocks';

interface Schema extends DBSchema {
  cases: { key: string; value: PetCase; indexes: { au: string; mine: number; watch: number } };
  matches: { key: [string, string]; value: MatchRow; indexes: { a: string; b: string } };
  kv: { key: string; value: unknown };
  blobs: { key: string; value: { b: Uint8Array; at: number } }; // photo bytes by hex digest (gallery photos)
  votes: { key: [string, string]; value: Vote; indexes: { au: string; p: string } }; // community votes on pairs, by [pair, voter]
  knocks: { key: string; value: Knock; indexes: { au: string; c: string } }; // encrypted messages to case owners and their replies
}

export type DB = IDBPDatabase<Schema>;

let dbp: Promise<DB> | null = null;

/** IndexedDB, not localStorage: async, no 5 MB ceiling, stores photo bytes as they are. */
export function db(): Promise<DB> {
  dbp ??= openDB<Schema>('mm-mobile', 4, {
    upgrade(d, old) {
      if (old < 1) v1(d);
      if (old < 2) d.createObjectStore('blobs');
      if (old < 3) {
        const v = d.createObjectStore('votes', { keyPath: ['p', 'au'] });
        v.createIndex('au', 'au');
        v.createIndex('p', 'p');
      }
      if (old < 4) {
        const k = d.createObjectStore('knocks', { keyPath: 'k' });
        k.createIndex('au', 'au');
        k.createIndex('c', 'c');
      }
    },
    // An older copy of the app (another tab, the installed window) holds the database open and is not letting go.
    // The open waits until it closes; tell the page so it can say what to do instead of loading forever.
    blocked() {
      globalThis.dispatchEvent?.(new Event('mm-db-blocked'));
    },
    // A newer version of the app opened in another tab wants to upgrade: let it.
    blocking() {
      void dbp?.then((x) => x.close());
      dbp = null;
    },
  });
  return dbp;
}

function v1(d: IDBPDatabase<Schema>) {
  const cases = d.createObjectStore('cases', { keyPath: 'id' });
  cases.createIndex('au', 'au');
  cases.createIndex('mine', 'mine');
  cases.createIndex('watch', 'watch');
  const m = d.createObjectStore('matches', { keyPath: ['a', 'b'] });
  m.createIndex('a', 'a');
  m.createIndex('b', 'b');
  d.createObjectStore('kv');
}

export async function kvGet<T>(key: string, fallback: T): Promise<T> {
  const v = await (await db()).get('kv', key);
  return v === undefined ? fallback : (v as T);
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  await (await db()).put('kv', value, key);
}

export const getCase = async (id: string) => (await db()).get('cases', id);
export const allCases = async () => (await db()).getAll('cases');
export const putCase = async (c: PetCase) => {
  await (await db()).put('cases', c);
  changed();
};

export async function deleteCase(id: string) {
  const d = await db();
  const tx = d.transaction(['cases', 'matches', 'knocks'], 'readwrite');
  await tx.objectStore('cases').delete(id);
  for (const ix of ['a', 'b'] as const) {
    for (const k of await tx.objectStore('matches').index(ix).getAllKeys(id)) await tx.objectStore('matches').delete(k);
  }
  for (const k of await tx.objectStore('knocks').index('c').getAllKeys(id)) await tx.objectStore('knocks').delete(k);
  await tx.done;
  changed();
}

/** Stores photo bytes under their digest. Same bytes, one copy. */
export async function putBlobs(items: Uint8Array[]): Promise<void> {
  const keyed = await Promise.all(items.map(async (b) => [toHex(await digest16(b)), b] as const));
  const tx = (await db()).transaction('blobs', 'readwrite');
  const at = Date.now();
  for (const [k, b] of keyed) await tx.store.put({ b, at }, k);
  await tx.done;
}

/** Bytes for a digest, or null if this phone does not hold them. */
export async function getBlob(d: Uint8Array | null): Promise<Uint8Array | null> {
  if (!d) return null;
  return (await (await db()).get('blobs', toHex(d)))?.b ?? null;
}

/** Deletes photo bytes no stored case points to. */
export async function gcBlobs(): Promise<number> {
  const d = await db();
  const used = new Set<string>();
  for (const c of await d.getAll('cases')) {
    for (const i of c.gal ?? []) {
      used.add(toHex(i.d));
      if (i.hd) used.add(toHex(i.hd));
    }
  }
  const tx = d.transaction('blobs', 'readwrite');
  let n = 0;
  for (const k of await tx.store.getAllKeys()) {
    if (!used.has(k)) {
      await tx.store.delete(k);
      n++;
    }
  }
  await tx.done;
  return n;
}

/** Drops expired cases that are not mine or followed. Runs at start-up. */
export async function purgeExpired(now = Date.now()): Promise<number> {
  const d = await db();
  let n = 0;
  for (const c of await d.getAll('cases')) {
    if (c.exp < now && !c.mine && !c.watch) {
      await deleteCase(c.id);
      n++;
    }
  }
  await gcBlobs();
  return n;
}

// Tells open pages (this tab and others) that cases changed.
const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('mm-db') : null;
const listeners = new Set<() => void>();
export function onChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
let pending = false;
export function changed(local = true) {
  if (pending) return;
  pending = true;
  queueMicrotask(() => {
    pending = false;
    listeners.forEach((f) => f());
    if (local) bc?.postMessage('changed');
  });
}
if (bc) bc.onmessage = () => changed(false);
