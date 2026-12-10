/**
 * Staff link (docs/staff.md): a misionmascota.org staff member links this phone to their account, for the app's staff
 * tools. Linking makes a second Ed25519 key, made non-extractable so it never leaves this browser: it is not in backups
 * (backup.ts exports only the phone key), case files or syncs. The phone key that signs cases is never linked.
 *
 * The person asks for a code in Mi cuenta → Teléfonos del equipo on the site and types it here with a name for the
 * phone. Every request after that is signed with the staff key (publish.ts `signedMessage`), and the site checks the
 * account's permissions each time, so losing them there stops this phone too. No token is kept.
 *
 * The site's half is App\Services\MobileApp\AppStaff.
 */
import { kvGet, kvSet } from './db';
import { toB64url } from './bytes';
import { MM_API } from './mm';
import { signedMessage, type SignedAction } from './publish';

export interface StaffLink {
  pk: string; // the staff key, base64url raw
  priv: CryptoKey; // non-extractable
  name: string; // this phone, as named when linking
  user: string; // the account's name on the site
  at: number; // linked, ms
}

/** Why the site said no, in words for the person; `gone` when the link no longer stands and was forgotten. */
export class StaffError extends Error {
  constructor(message: string, public gone = false) {
    super(message);
  }
}

const KEY = 'staff';
export const CODE = /^[A-HJ-NP-Z2-9]{8}$/; // AppStaff::ALPHABET, 8 characters
export const NAME_MAX = 40;

export const loadStaff = () => kvGet<StaffLink | null>(KEY, null);
const forget = () => kvSet(KEY, null);

/** Uppercase, without spaces or dashes: how the site reads a code. */
export const normalizeCode = (s: string) => s.replace(/[\s-]+/g, '').toUpperCase();

async function signWith(priv: CryptoKey, action: SignedAction, pk: string, fields: string[] = []) {
  const t = Date.now();
  const sig = new Uint8Array(await crypto.subtle.sign('Ed25519', priv, new TextEncoder().encode(signedMessage(action, pk, t, fields))));
  return { au: pk, t, sig: toB64url(sig) };
}

async function post(path: string, body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
  let res: Response;
  try {
    res = await fetch(`${MM_API}/app-staff/${path}`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new StaffError('No hay conexión con misionmascota.org. Probá de nuevo.');
  }
  return { status: res.status, body: ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown> };
}

function message(body: Record<string, unknown>, status: number): string {
  const errors = body.errors as Record<string, string[]> | undefined;
  const first = errors && Object.values(errors).flat()[0];
  return first || (body.message as string | undefined) || `misionmascota.org respondió con un error (HTTP ${status}).`;
}

/** Links this phone with the code the site showed. A fresh staff key each try; kept only once the site took it. */
export async function linkStaff(code: string, name: string): Promise<StaffLink> {
  const c = normalizeCode(code);
  const n = name.trim().slice(0, NAME_MAX);
  if (!CODE.test(c)) throw new StaffError('El código tiene 8 letras y números, como aparece en tu cuenta.');
  if (!n) throw new StaffError('Poné un nombre para este teléfono, para reconocerlo en tu cuenta.');
  const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, false, ['sign', 'verify'])) as CryptoKeyPair;
  const pk = toB64url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
  const { status, body } = await post('link', { ...(await signWith(pair.privateKey, 'staff-link', pk, [c, n])), code: c, name: n });
  if (status !== 201) throw new StaffError(message(body, status));
  const link: StaffLink = { pk, priv: pair.privateKey, name: n, user: String(body.user ?? ''), at: Date.now() };
  await kvSet(KEY, link);
  return link;
}

/**
 * Asks the site whether this phone is still linked, and refreshes the account name. Forgets the link when the site
 * says it no longer stands (unlinked there, or the account left the team). Null when not linked.
 */
export async function checkStaff(): Promise<StaffLink | null> {
  const link = await loadStaff();
  if (!link) return null;
  const { status, body } = await post('me', await signWith(link.priv, 'staff-me', link.pk));
  if (status === 401 || status === 403) {
    await forget();
    throw new StaffError(message(body, status), true);
  }
  if (status !== 200) throw new StaffError(message(body, status));
  const fresh = { ...link, user: String(body.user ?? link.user), name: String(body.name ?? link.name) };
  await kvSet(KEY, fresh);
  return fresh;
}

/** Unlinks this phone on the site and forgets the staff key. Offline or refused, it still forgets here. */
export async function unlinkStaff(): Promise<{ remote: boolean }> {
  const link = await loadStaff();
  if (!link) return { remote: true };
  let remote = false;
  try {
    const { status } = await post('unlink', await signWith(link.priv, 'staff-unlink', link.pk));
    remote = status === 200 || status === 401; // 401: the site had already forgotten it
  } catch {
    remote = false;
  }
  await forget();
  return { remote };
}
