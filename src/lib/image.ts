export const MAX_PHOTO = 24 * 1024;
export const MAX_HD = 200 * 1024;

function canvas(w: number, h: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

async function toBytes(c: OffscreenCanvas | HTMLCanvasElement, type: string, quality: number): Promise<Uint8Array> {
  const blob =
    'convertToBlob' in c
      ? await c.convertToBlob({ type, quality })
      : await new Promise<Blob>((r, j) => c.toBlob((b) => (b ? r(b) : j(new Error('toBlob'))), type, quality));
  return new Uint8Array(await blob.arrayBuffer());
}

/** 64-bit difference hash: 9x8 greyscale, one bit per "left brighter than right". Survives resizing and recompression. */
export function dhash(src: CanvasImageSource): string {
  const c = canvas(9, 8);
  const g = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  g.drawImage(src, 0, 0, 9, 8);
  const d = g.getImageData(0, 0, 9, 8).data;
  const lum = (x: number, y: number) => {
    const i = (y * 9 + x) * 4;
    return d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
  };
  let hex = '';
  for (let y = 0; y < 8; y++) {
    let byte = 0;
    for (let x = 0; x < 8; x++) byte = (byte << 1) | (lum(x, y) > lum(x + 1, y) ? 1 : 0);
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

export function hamming(a: string, b: string): number {
  let n = 0;
  for (let i = 0; i < 16; i += 4) {
    let x = parseInt(a.slice(i, i + 4), 16) ^ parseInt(b.slice(i, i + 4), 16);
    while (x) {
      n += x & 1;
      x >>= 1;
    }
  }
  return n;
}

async function encode(
  bmp: ImageBitmap,
  sizes: number[],
  qualities: number[],
  maxBytes: number,
): Promise<Uint8Array> {
  let bytes: Uint8Array = new Uint8Array();
  for (const max of sizes) {
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const c = canvas(w, h);
    const g = c.getContext('2d') as CanvasRenderingContext2D;
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, w, h);
    for (const q of qualities) {
      bytes = await toBytes(c, 'image/webp', q);
      if (bytes[0] !== 0x52) bytes = await toBytes(c, 'image/jpeg', q); // no WebP encoder (older Safari)
      if (bytes.length <= maxBytes) return bytes;
    }
  }
  return bytes.length <= maxBytes ? bytes : new Uint8Array();
}

export interface Photos {
  thumb: Uint8Array; // ≤ MAX_PHOTO, for lists and QR codes
  hd: Uint8Array | null; // ≤ MAX_HD, for the case page and direct connections
  ph: string;
}

/**
 * Two versions of one photo: a small thumbnail that fits a few QR frames, and an HD copy
 * that travels over the direct connection. Each tries smaller sizes and lower quality until it fits.
 */
export async function makePhotos(blob: Blob): Promise<Photos> {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  try {
    const ph = dhash(bmp);
    const thumb = await encode(bmp, [320, 240], [0.72, 0.6, 0.45], MAX_PHOTO);
    const small = Math.max(bmp.width, bmp.height) <= 320;
    const hd = small ? null : await encode(bmp, [1280, 1024, 800], [0.82, 0.72, 0.62], MAX_HD);
    return { thumb, hd: hd && hd.length ? hd : null, ph };
  } finally {
    bmp.close();
  }
}

/** Thumbnail only (photos fetched from misionmascota.org). */
export async function makeThumb(blob: Blob): Promise<{ bytes: Uint8Array; ph: string }> {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  try {
    return { bytes: await encode(bmp, [320, 240], [0.72, 0.6, 0.45], MAX_PHOTO), ph: dhash(bmp) };
  } finally {
    bmp.close();
  }
}
