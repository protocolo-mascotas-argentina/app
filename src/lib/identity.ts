import { kvGet, kvSet } from './db';
import { fromB64url, own, toB64url } from './bytes';

export interface Identity {
  pk: string; // base64url raw Ed25519 public key: the author id on every case
  priv: CryptoKey;
}

let cached: Promise<Identity> | null = null;

/**
 * One Ed25519 key pair per phone, made on first run. Only the key that made a case can
 * update or close it, so a peer cannot hijack someone else's case while it travels.
 */
export function identity(): Promise<Identity> {
  cached ??= (async () => {
    const saved = await kvGet<{ pk: string; priv: CryptoKey } | null>('identity', null);
    if (saved) return saved;
    const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const pk = toB64url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
    const id = { pk, priv: pair.privateKey };
    await kvSet('identity', id);
    return id;
  })();
  return cached;
}

export async function sign(data: Uint8Array): Promise<Uint8Array> {
  const { priv } = await identity();
  return new Uint8Array(await crypto.subtle.sign('Ed25519', priv, own(data)));
}

const keyCache = new Map<string, Promise<CryptoKey>>();
export async function verify(pk: string, sig: Uint8Array, data: Uint8Array): Promise<boolean> {
  try {
    let key = keyCache.get(pk);
    if (!key) {
      key = crypto.subtle.importKey('raw', fromB64url(pk), { name: 'Ed25519' }, false, ['verify']);
      keyCache.set(pk, key);
    }
    return await crypto.subtle.verify('Ed25519', await key, own(sig), own(data));
  } catch {
    return false;
  }
}

/** For backups: the private key as JWK. */
export async function exportIdentity(): Promise<{ pk: string; jwk: JsonWebKey }> {
  const { pk, priv } = await identity();
  return { pk, jwk: await crypto.subtle.exportKey('jwk', priv) };
}

export async function importIdentity(data: { pk: string; jwk: JsonWebKey }): Promise<void> {
  const priv = await crypto.subtle.importKey('jwk', data.jwk, { name: 'Ed25519' }, true, ['sign']);
  await kvSet('identity', { pk: data.pk, priv });
  cached = Promise.resolve({ pk: data.pk, priv });
}
