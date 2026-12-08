import { concat } from './bytes';

/**
 * WebRTC data channel whose offer and answer travel inside QR codes: no signaling server.
 * The SDP is cut down to what a data channel needs (~150 bytes) and rebuilt on the other side.
 */
export type Cand = [string, number, 'h' | 's' | 'r']; // address, port, host/srflx/relay
export interface CompactSdp {
  u: string; // ice-ufrag
  p: string; // ice-pwd
  f: Uint8Array; // sha-256 DTLS fingerprint
  c: Cand[];
  a?: 1; // answerer chose DTLS role "passive" (browsers normally pick "active")
}

export function compactSdp(sdp: string): CompactSdp {
  const line = (k: string) => sdp.match(new RegExp(`^a=${k}:(.+)$`, 'm'))?.[1].trim() ?? '';
  const fp = line('fingerprint').replace(/^sha-256\s+/i, '');
  const c: Cand[] = [];
  for (const m of sdp.matchAll(/^a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ (host|srflx|relay)/gim)) {
    const t = m[3] === 'host' ? 'h' : m[3] === 'srflx' ? 's' : 'r';
    if (!c.some((x) => x[0] === m[1] && x[1] === +m[2])) c.push([m[1], +m[2], t]);
  }
  return {
    u: line('ice-ufrag'),
    p: line('ice-pwd'),
    f: new Uint8Array(fp.split(':').filter(Boolean).map((h) => parseInt(h, 16))),
    c: c.slice(0, 6),
    ...(line('setup') === 'passive' ? { a: 1 as const } : {}),
  };
}

export function expandSdp(s: CompactSdp, type: 'offer' | 'answer'): string {
  const fp = [...s.f].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
  const prio = { h: 2122260223, s: 1686052607, r: 41885439 };
  const cands = s.c.map(([ip, port, t], i) => {
    const typ = t === 'h' ? 'host' : t === 's' ? 'srflx raddr 0.0.0.0 rport 9' : 'relay raddr 0.0.0.0 rport 9';
    return `a=candidate:${i + 1} 1 udp ${prio[t] - i} ${ip} ${port} typ ${typ}`;
  });
  return [
    'v=0', 'o=- 1 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0', 'a=msid-semantic: WMS',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
    `a=ice-ufrag:${s.u}`, `a=ice-pwd:${s.p}`, `a=fingerprint:sha-256 ${fp}`,
    `a=setup:${type === 'offer' ? 'actpass' : s.a ? 'passive' : 'active'}`, 'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:262144',
    ...cands, 'a=end-of-candidates', '',
  ].join('\r\n');
}

function gathered(pc: RTCPeerConnection, ms: number): Promise<void> {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const done = () => {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    };
    const check = () => pc.iceGatheringState === 'complete' && done();
    const timer = setTimeout(done, ms);
    pc.addEventListener('icegatheringstatechange', check);
  });
}

export const rtcAvailable = () => typeof RTCPeerConnection !== 'undefined';

export class Peer {
  pc: RTCPeerConnection;
  channel: Promise<RTCDataChannel>;
  private resolveCh!: (c: RTCDataChannel) => void;

  constructor(iceServers: RTCIceServer[]) {
    this.pc = new RTCPeerConnection({ iceServers });
    this.channel = new Promise((r) => (this.resolveCh = r));
  }

  private wire(ch: RTCDataChannel) {
    ch.binaryType = 'arraybuffer';
    if (ch.readyState === 'open') this.resolveCh(ch);
    else ch.addEventListener('open', () => this.resolveCh(ch), { once: true });
  }

  /** Side A: makes the offer that goes in the first QR. */
  async offer(): Promise<CompactSdp> {
    this.wire(this.pc.createDataChannel('mm', { ordered: true }));
    await this.pc.setLocalDescription(await this.pc.createOffer());
    await gathered(this.pc, 2500);
    return compactSdp(this.pc.localDescription!.sdp);
  }

  /** Side B: takes A's offer and makes the answer for the reply QR. */
  async answer(offer: CompactSdp): Promise<CompactSdp> {
    this.pc.addEventListener('datachannel', (e) => this.wire(e.channel));
    await this.pc.setRemoteDescription({ type: 'offer', sdp: expandSdp(offer, 'offer') });
    await this.pc.setLocalDescription(await this.pc.createAnswer());
    await gathered(this.pc, 2500);
    return compactSdp(this.pc.localDescription!.sdp);
  }

  /** Side A: takes B's answer. The channel then opens if the phones can reach each other. */
  async accept(answer: CompactSdp): Promise<void> {
    await this.pc.setRemoteDescription({ type: 'answer', sdp: expandSdp(answer, 'answer') });
  }

  /** Resolves the channel, or null after ms (different networks, no STUN, CGNAT...). */
  open(ms: number): Promise<RTCDataChannel | null> {
    return Promise.race([this.channel, new Promise<null>((r) => setTimeout(() => r(null), ms))]);
  }

  close() {
    try {
      this.pc.close();
    } catch {
      /* already closed */
    }
  }
}

// Data channel messages are split into 64 KB chunks: every browser accepts that size.
// Chunk = [1 if last chunk of the message else 0] + bytes. A zero-length message ends the transfer.
const CHUNK = 64 * 1024;

/** Sends packed messages with back-pressure, then the end marker. */
export async function sendAll(ch: RTCDataChannel, msgs: Uint8Array[], onProgress?: (sent: number, total: number) => void): Promise<void> {
  ch.bufferedAmountLowThreshold = 256 * 1024;
  const total = msgs.reduce((n, m) => n + m.length, 0);
  let sent = 0;
  for (const m of msgs) {
    for (let o = 0; o < m.length || o === 0; o += CHUNK) {
      if (ch.bufferedAmount > 1024 * 1024) {
        await new Promise<void>((r) => ch.addEventListener('bufferedamountlow', () => r(), { once: true }));
      }
      const part = m.subarray(o, o + CHUNK);
      const chunk = new Uint8Array(part.length + 1);
      chunk[0] = o + CHUNK >= m.length ? 1 : 0;
      chunk.set(part, 1);
      ch.send(chunk);
      sent += part.length;
      onProgress?.(sent, total);
      if (!m.length) break;
    }
  }
  ch.send(new Uint8Array(0));
}

/**
 * Buffers everything the peer sends from the moment it is made, split into segments by the end marker.
 * Several rounds can run on one channel without losing messages that arrive between them.
 */
export class Inbox {
  private ready: Uint8Array[][] = [];
  private got: Uint8Array[] = [];
  private parts: Uint8Array[] = [];
  private closed = false;
  private waiting: { resolve: (m: Uint8Array[]) => void; reject: (e: Error) => void; ms: number; timer: ReturnType<typeof setTimeout> } | null = null;

  constructor(ch: RTCDataChannel) {
    ch.addEventListener('message', (e) => {
      const b = new Uint8Array(e.data as ArrayBuffer);
      if (b.length === 0) {
        this.ready.push(this.got);
        this.got = [];
      } else {
        this.parts.push(b.subarray(1));
        if (b[0] === 1) {
          this.got.push(concat(this.parts));
          this.parts = [];
        }
      }
      this.pump();
    });
    ch.addEventListener('close', () => {
      this.closed = true;
      this.pump();
    }, { once: true });
  }

  private pump() {
    const w = this.waiting;
    if (!w) return;
    clearTimeout(w.timer);
    if (this.ready.length) {
      this.waiting = null;
      w.resolve(this.ready.shift()!);
    } else if (this.closed) {
      this.waiting = null;
      w.reject(new Error('closed'));
    } else w.timer = setTimeout(() => this.fail(new Error('timeout')), w.ms); // traffic resets the clock
  }

  private fail(e: Error) {
    const w = this.waiting;
    this.waiting = null;
    w?.reject(e);
  }

  /** The next segment, or rejects after ms with no traffic, or when the channel closes. */
  next(ms = 20000): Promise<Uint8Array[]> {
    return new Promise((resolve, reject) => {
      this.waiting = { resolve, reject, ms, timer: setTimeout(() => this.fail(new Error('timeout')), ms) };
      this.pump();
    });
  }
}
