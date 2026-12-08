/**
 * Base45 (RFC 9285). Its alphabet is exactly the QR alphanumeric set, so binary data
 * fits a QR code at ~97% of byte-mode density, and every scanner returns it unchanged
 * (byte mode is often mangled by text decoding in BarcodeDetector).
 */
const A = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const IDX = new Map([...A].map((c, i) => [c, i]));

export function encode45(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    let n = bytes[i] * 256 + bytes[i + 1];
    const c = n % 45;
    n = (n - c) / 45;
    const d = n % 45;
    const e = (n - d) / 45;
    out += A[c] + A[d] + A[e];
  }
  if (bytes.length % 2) {
    const n = bytes[bytes.length - 1];
    out += A[n % 45] + A[Math.floor(n / 45)];
  }
  return out;
}

export function decode45(s: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(Math.floor(s.length / 3) * 2 + (s.length % 3 === 2 ? 1 : 0));
  let o = 0;
  for (let i = 0; i < s.length; i += 3) {
    const chunk = s.slice(i, i + 3);
    const v = [...chunk].map((ch) => {
      const x = IDX.get(ch);
      if (x === undefined) throw new Error('base45: bad char');
      return x;
    });
    if (v.length === 3) {
      const n = v[0] + v[1] * 45 + v[2] * 2025;
      if (n > 0xffff) throw new Error('base45: overflow');
      out[o++] = n >> 8;
      out[o++] = n & 0xff;
    } else if (v.length === 2) {
      const n = v[0] + v[1] * 45;
      if (n > 0xff) throw new Error('base45: overflow');
      out[o++] = n;
    } else throw new Error('base45: bad length');
  }
  return out;
}
