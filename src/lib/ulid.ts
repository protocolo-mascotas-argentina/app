const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** ULID: 48-bit time + 80 random bits, Crockford base32. Unique across phones, sorts by creation. */
export function ulid(now = Date.now()): string {
  let t = '';
  for (let i = 0; i < 10; i++) {
    t = B32[now % 32] + t;
    now = Math.floor(now / 32);
  }
  const rnd = crypto.getRandomValues(new Uint8Array(16));
  let r = '';
  for (let i = 0; i < 16; i++) r += B32[rnd[i] & 31];
  return t + r;
}

/** Creation time a ULID carries in its first 10 characters; null if `id` is not one. */
export function ulidTime(id: string): number | null {
  if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) return null;
  let t = 0;
  for (let i = 0; i < 10; i++) t = t * 32 + B32.indexOf(id[i]);
  return t;
}
