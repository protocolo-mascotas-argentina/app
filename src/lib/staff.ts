/**
 * Account link (docs/staff.md): anyone with a misionmascota.org account links this phone. Started as staff-only, hence
 * the names. Linking makes a second Ed25519 key, non-extractable so it never leaves this browser: it is not in backups
 * (backup.ts exports only the phone key), case files or syncs.
 *
 * The person asks for a code in Mi cuenta → App del teléfono on the site and types it here with a name for the phone.
 * The key then co-signs sightings (sightings.ts), which go out without the review window while the account qualifies,
 * credited to it; the site then knows this phone's sightings are the account's. Staff also get Revisión, every request
 * checked against the account's permissions at that moment. No token is kept.
 *
 * The site's half is App\Services\MobileApp\AppStaff.
 */
import { kvGet, kvSet } from './db';
import { toB64url } from './bytes';
import { MM_API } from './mm';
import { signedMessage, type SignedAction } from './publish';
import type { Reason } from './moderation';

export interface StaffLink {
  pk: string; // the staff key, base64url raw
  priv: CryptoKey; // non-extractable
  name: string; // this phone, as named when linking
  user: string; // the account's name on the site
  at: number; // linked, ms
  staff?: boolean; // the account may review sightings; missing on links made before accounts could link (all staff)
  skips?: boolean; // its sightings go out without the review window now
  whyNot?: string | null; // why they don't, in the site's words
}

/** What the site says about the account behind a link (AppStaff::describe). */
function facts(body: Record<string, unknown>): Pick<StaffLink, 'staff' | 'skips' | 'whyNot'> {
  return {
    staff: body.staff === undefined ? undefined : !!body.staff,
    skips: body.skips_review === undefined ? undefined : !!body.skips_review,
    whyNot: typeof body.why_not === 'string' ? body.why_not : null,
  };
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
  const link: StaffLink = { pk, priv: pair.privateKey, name: n, user: String(body.user ?? ''), at: Date.now(), ...facts(body) };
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
  if (status === 401) {
    await forget();
    throw new StaffError(message(body, status), true);
  }
  if (status !== 200) throw new StaffError(message(body, status));
  const fresh = { ...link, user: String(body.user ?? link.user), name: String(body.name ?? link.name), ...facts(body) };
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

// ── review (phase C) ─────────────────────────────────────────

/** An app sighting waiting in the site's review window, as AppStaffQueue sends it: the case in the app's own codes. */
export interface PendingSighting {
  id: number;
  received_at: string;
  auto_at: string | null; // when it is approved by itself, if nobody acts
  case: {
    sp: 'D' | 'C';
    sex?: 'M' | 'F' | 'U';
    size?: number;
    coat?: number;
    pat?: string;
    colors?: string[];
    breed?: string;
    collar?: string;
    desc?: string;
    date?: string;
    state?: string;
    city?: string;
    zone?: string;
    lat?: number;
    lng?: number;
  };
  photos: string[];
  admin_url: string | null;
}

export interface Queue {
  items: PendingSighting[];
  page: number;
  more: boolean;
  total: number;
}

/** Someone settled it first: what and who, from the site's 409. */
export class AlreadyReviewed extends StaffError {
  constructor(message: string, public status: string | null, public by: string | null) {
    super(message);
  }
}

async function staffCall(path: string, action: SignedAction, fields: string[], extra: Record<string, unknown>) {
  const link = await loadStaff();
  if (!link) throw new StaffError('Este teléfono no está vinculado a una cuenta del equipo.', true);
  const res = await post(path, { ...(await signWith(link.priv, action, link.pk, fields)), ...extra });
  if (res.status === 401) {
    await forget(); // unlinked on the site
    throw new StaffError(message(res.body, res.status), true);
  }
  if (res.status === 403) {
    await kvSet(KEY, { ...link, staff: false }); // still linked: just not staff (any more)
    throw new StaffError(message(res.body, res.status));
  }
  return res;
}

/** One page of pending app sightings, oldest first. Online only. */
export async function fetchQueue(page = 1): Promise<Queue> {
  const { status, body } = await staffCall('sightings/queue', 'staff-queue', [String(page)], { page });
  if (status !== 200) throw new StaffError(message(body, status));
  return body as unknown as Queue;
}

/** Approves or rejects a pending sighting on the site. Throws AlreadyReviewed when someone else did first. */
export async function reviewSighting(id: number, verdict: 'approve' | 'reject', reason?: Reason): Promise<void> {
  if (verdict === 'reject' && !reason) throw new StaffError('Elegí por qué lo rechazás.');
  const r = verdict === 'reject' ? reason! : '';
  const { status, body } = await staffCall('sightings/review', 'staff-act', [String(id), verdict, r], { id, verdict, ...(r ? { reason: r } : {}) });
  if (status === 409) throw new AlreadyReviewed(message(body, status), (body.status as string) ?? null, (body.by as string) ?? null);
  if (status !== 200) throw new StaffError(message(body, status));
}

/** The account key's signature over a message the phone key signed (a sighting), or null when not linked. */
export async function cosign(message: Uint8Array): Promise<{ ak: string; asig: string } | null> {
  const link = await loadStaff();
  if (!link) return null;
  const sig = new Uint8Array(await crypto.subtle.sign('Ed25519', link.priv, message.slice()));
  return { ak: link.pk, asig: toB64url(sig) };
}
