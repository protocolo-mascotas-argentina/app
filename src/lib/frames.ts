import { decode45, encode45 } from './base45';
import { concat } from './bytes';

/**
 * Splits a message into QR frames shown in a loop. The scanner keeps frames by index,
 * so missing one only costs waiting for the next loop. Header: 'M' 1 sid(2) idx(2) total(2).
 */
export const FRAME_BYTES = 480;
const MAGIC = 0x4d;

export function toFrames(msg: Uint8Array, size = FRAME_BYTES): string[] {
  const total = Math.max(1, Math.ceil(msg.length / size));
  if (total > 0xffff) throw new Error('Mensaje demasiado grande para QR');
  const sid = crypto.getRandomValues(new Uint16Array(1))[0];
  const frames: string[] = [];
  for (let i = 0; i < total; i++) {
    const head = new Uint8Array([MAGIC, 1, sid >> 8, sid & 255, i >> 8, i & 255, total >> 8, total & 255]);
    frames.push(encode45(concat([head, msg.subarray(i * size, (i + 1) * size)])));
  }
  return frames;
}

export interface Progress {
  have: number;
  total: number;
  done?: Uint8Array;
}

export class Collector {
  private sid = -1;
  private parts = new Map<number, Uint8Array>();
  private total = 0;
  private finished = new Set<number>(); // sessions already delivered, so a looping QR is not read twice

  /** Feeds one scanned text. Returns progress, or null if the text is not one of our frames. */
  add(text: string): Progress | null {
    let b: Uint8Array;
    try {
      b = decode45(text);
    } catch {
      return null;
    }
    if (b.length < 8 || b[0] !== MAGIC || b[1] !== 1) return null;
    const sid = (b[2] << 8) | b[3];
    const idx = (b[4] << 8) | b[5];
    const total = (b[6] << 8) | b[7];
    if (this.finished.has(sid)) return { have: total, total };
    if (sid !== this.sid) {
      this.sid = sid;
      this.parts.clear();
      this.total = total;
    }
    if (idx < total && !this.parts.has(idx)) this.parts.set(idx, b.subarray(8));
    const p: Progress = { have: this.parts.size, total: this.total };
    if (this.parts.size === this.total) {
      p.done = concat([...Array(this.total).keys()].map((i) => this.parts.get(i)!));
      this.finished.add(sid);
      this.parts.clear();
      this.sid = -1;
    }
    return p;
  }
}
