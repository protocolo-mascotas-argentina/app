/** Bloom filter: "which cases I already have", sent in the first QR so the peer only sends what is missing. */
export interface BloomData {
  m: number; // bits
  k: number; // hash count
  b: Uint8Array;
  /**
   * Salt mixed into the hashes, new for every filter. Without it a case that is a false positive against a set
   * stays one at every sync and never gets sent; with it the false positives change each time.
   * Missing (older phones) means 0, which gives the old unsalted positions.
   */
  s?: number;
}

function fnv(s: string, seed: number): number {
  let h = 0x811c9dc5 ^ seed;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function positions(key: string, m: number, k: number, salt: number): number[] {
  const h1 = fnv(key, salt);
  const h2 = fnv(key, 0x9e3779b9 ^ salt) | 1;
  const out: number[] = [];
  for (let i = 0; i < k; i++) out.push(((h1 + Math.imul(i, h2)) >>> 0) % m);
  return out;
}

const randomSalt = () => crypto.getRandomValues(new Uint32Array(1))[0];

/** ~1% false positives up to the cap; past it the rate rises and a few cases wait for the next sync. */
export function makeBloom(keys: string[], maxBits = 32768, salt = randomSalt()): BloomData {
  const m = Math.max(256, Math.min(maxBits, Math.ceil((keys.length * 9.6) / 8) * 8));
  const k = 7;
  const b = new Uint8Array(m / 8);
  for (const key of keys) for (const p of positions(key, m, k, salt)) b[p >> 3] |= 1 << (p & 7);
  return salt ? { m, k, b, s: salt } : { m, k, b };
}

export function bloomHas(f: BloomData, key: string): boolean {
  if (!f || !f.m || !f.b || f.b.length * 8 < f.m || !(f.k >= 1 && f.k <= 16)) return false; // k comes from the peer: bounded
  const salt = Number.isInteger(f.s) ? f.s! >>> 0 : 0;
  return positions(key, f.m, f.k, salt).every((p) => (f.b[p >> 3] & (1 << (p & 7))) !== 0);
}
