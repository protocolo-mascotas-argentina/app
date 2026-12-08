import { kvGet, kvSet } from './db';
import { cborEncode } from './codec';
import { own } from './bytes';
import { identity, sign, verify } from './identity';

/**
 * Sealed boxes for knocks: anyone can encrypt to a phone's X25519 public key, only that phone opens it.
 * Each box uses a fresh ephemeral key, so two boxes to the same phone share nothing a relay could link.
 * Format: ephemeral public key (32) | IV (12) | AES-256-GCM ciphertext with tag.
 * The key is derived with HKDF-SHA256 over the X25519 secret, salted with both public keys.
 *
 * X25519 comes from WebCrypto where the browser has it, and from @noble/curves (loaded on demand) where it
 * does not (older iPhones). Keys are kept as raw 32-byte values, so both paths read the same stored key.
 */
export interface BoxKey {
  pub: Uint8Array;
  priv: Uint8Array;
}

const INFO = new TextEncoder().encode('mm-box-1');
const PKCS8_X25519 = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x04, 0x22, 0x04, 0x20]);
export const BOX_OVERHEAD = 32 + 12 + 16;

interface Impl {
  keygen(): Promise<BoxKey>;
  dh(priv: Uint8Array, pub: Uint8Array): Promise<Uint8Array>;
}

const webImpl: Impl = {
  async keygen() {
    const pair = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const pk8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
    return { pub, priv: pk8.slice(pk8.length - 32) };
  },
  async dh(priv, pub) {
    const p8 = new Uint8Array(48);
    p8.set(PKCS8_X25519);
    p8.set(priv, 16);
    const sk = await crypto.subtle.importKey('pkcs8', p8, { name: 'X25519' }, false, ['deriveBits']);
    const pk = await crypto.subtle.importKey('raw', own(pub), { name: 'X25519' }, false, []);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'X25519', public: pk }, sk, 256));
  },
};

async function nobleImpl(): Promise<Impl> {
  const { x25519 } = await import('@noble/curves/ed25519.js');
  return {
    async keygen() {
      const priv = x25519.utils.randomSecretKey();
      return { pub: x25519.getPublicKey(priv), priv };
    },
    async dh(priv, pub) {
      return x25519.getSharedSecret(priv, pub);
    },
  };
}

let impl: Promise<Impl> | null = null;
function getImpl(): Promise<Impl> {
  impl ??= (async () => {
    try {
      await webImpl.keygen();
      return webImpl;
    } catch {
      return nobleImpl();
    }
  })();
  return impl;
}

/** Tests: run with the pure-JS curve, as on a browser without WebCrypto X25519. */
export function useNoble(on = true) {
  impl = on ? nobleImpl() : Promise.resolve(webImpl);
}

export const newBoxKey = async () => (await getImpl()).keygen();

async function aesKey(shared: Uint8Array, eph: Uint8Array, to: Uint8Array): Promise<CryptoKey> {
  const salt = new Uint8Array(64);
  salt.set(eph);
  salt.set(to, 32);
  const ikm = await crypto.subtle.importKey('raw', own(shared), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: INFO }, ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Encrypts to a phone's public key. */
export async function seal(to: Uint8Array, plain: Uint8Array): Promise<Uint8Array> {
  const x = await getImpl();
  const eph = await x.keygen();
  const key = await aesKey(await x.dh(eph.priv, to), eph.pub, to);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, own(plain)));
  const out = new Uint8Array(44 + ct.length);
  out.set(eph.pub);
  out.set(iv, 32);
  out.set(ct, 44);
  return out;
}

/** Opens a box sent to me. Null if it was not for this key or was changed on the way. */
export async function unseal(me: BoxKey, box: Uint8Array): Promise<Uint8Array | null> {
  if (box.length < BOX_OVERHEAD) return null;
  try {
    const x = await getImpl();
    const eph = box.slice(0, 32);
    const key = await aesKey(await x.dh(me.priv, eph), eph, me.pub);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.slice(32, 44) }, key, box.slice(44)));
  } catch {
    return null;
  }
}

// ── this phone's key ─────────────────────────────────────────

let cached: Promise<BoxKey> | null = null;

/** One X25519 key pair per phone, made on first use. Its public half travels with my cases (box record). */
export function boxKey(): Promise<BoxKey> {
  cached ??= (async () => {
    const saved = await kvGet<BoxKey | null>('box', null);
    if (saved?.pub?.length === 32 && saved.priv?.length === 32) return saved;
    const k = await newBoxKey();
    await kvSet('box', k);
    return k;
  })();
  return cached;
}

/** For backups. */
export async function importBoxKey(k: unknown): Promise<boolean> {
  const b = k as BoxKey | null;
  if (!(b?.pub instanceof Uint8Array) || !(b.priv instanceof Uint8Array) || b.pub.length !== 32 || b.priv.length !== 32) return false;
  const key = { pub: own(b.pub), priv: own(b.priv) };
  await kvSet('box', key);
  cached = Promise.resolve(key);
  return true;
}

// ── box record: ties the public key to the author, travels with each case ──

export const boxTuple = (au: string, pub: Uint8Array): unknown[] => ['x', 1, au, pub];
export type BoxWire = [unknown[], Uint8Array];

/** My box record, signed with my phone key. */
export async function myBoxRecord(): Promise<{ bx: Uint8Array; bsig: Uint8Array; au: string }> {
  const { pub } = await boxKey();
  const { pk } = await identity();
  return { bx: pub, bsig: await sign(cborEncode(boxTuple(pk, pub))), au: pk };
}

/** Checks a box record against the case author. */
export async function fromBoxWire(w: unknown, au: string): Promise<{ bx: Uint8Array; bsig: Uint8Array } | null> {
  if (!Array.isArray(w) || !Array.isArray(w[0]) || !(w[1] instanceof Uint8Array) || w[1].length !== 64) return null;
  const [t, sig] = w as BoxWire;
  if (t.length !== 4 || t[0] !== 'x' || t[1] !== 1 || t[2] !== au || !(t[3] instanceof Uint8Array) || t[3].length !== 32) return null;
  if (!(await verify(au, own(sig), cborEncode(t)))) return null;
  return { bx: own(t[3]), bsig: own(sig) };
}
