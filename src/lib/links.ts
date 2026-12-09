import type { PetCase } from './types';

/**
 * Links to posts about the same case on other platforms ("También publicado en"): a Facebook group post, an Instagram
 * post or reel, a TikTok video. Only the author sets them; they travel in the links record (wire.ts linksTuple), signed
 * apart from the case and tied to its version. Profiles are not links: those are contact channels (contact.ts).
 *
 * Every link is kept in one canonical form (cleanLink), so the same post pasted twice is the same string, a peer's
 * list can be checked by cleaning it again, and two cases carrying one post can be told apart as possible duplicates.
 * Share buttons of Facebook and TikTok hand out redirect links (facebook.com/share/p/…, vm.tiktok.com/…) the phone
 * cannot follow (no CORS, no server); they are kept as they are, so they only match the exact same share link.
 */
export const MAX_LINKS = 5;
export const MAX_LINK = 200;

export type PlatformKey = 'fb' | 'ig' | 'tt' | 'x' | 'yt' | 'th' | 'wa';
export interface Platform {
  key: PlatformKey;
  label: string;
  tag: string; // short badge text
  hosts: string[]; // the host itself or any subdomain of it
  keep: string[]; // query parameters that name the post; every other one is dropped
}

export const PLATFORMS: Platform[] = [
  { key: 'fb', label: 'Facebook', tag: 'FB', hosts: ['facebook.com', 'fb.com', 'fb.watch', 'fb.me'], keep: ['story_fbid', 'fbid', 'id', 'v', 'set', 'multi_permalinks'] },
  { key: 'ig', label: 'Instagram', tag: 'IG', hosts: ['instagram.com', 'instagr.am'], keep: [] },
  { key: 'tt', label: 'TikTok', tag: 'TT', hosts: ['tiktok.com'], keep: [] },
  { key: 'x', label: 'X (Twitter)', tag: 'X', hosts: ['x.com', 'twitter.com'], keep: [] },
  { key: 'yt', label: 'YouTube', tag: 'YT', hosts: ['youtube.com', 'youtu.be'], keep: ['v'] },
  { key: 'th', label: 'Threads', tag: 'TH', hosts: ['threads.net', 'threads.com'], keep: [] },
  { key: 'wa', label: 'Canal de WhatsApp', tag: 'WA', hosts: ['whatsapp.com'], keep: [] },
];

// Subdomains that are the same site seen from a phone or an app's browser; dropped on known platforms only.
const MIRROR = /^(?:www|m|mobile|web|touch|mbasic)\./;
// Trackers dropped on any host.
const TRACKERS = /^(?:utm_.+|fbclid|gclid|igsh|igshid|si|mibextid|rdid|share_url|_r|_t|ref|ref_src)$/i;

const onHost = (host: string, d: string) => host === d || host.endsWith('.' + d);
const platformByHost = (host: string) => PLATFORMS.find((p) => p.hosts.some((d) => onHost(host, d))) ?? null;

/** The first web address in a piece of text (what share sheets hand over often has words around it). */
export function firstUrl(text: string | null | undefined): string | null {
  if (!text) return null;
  // A full address anywhere, else a bare one ("facebook.com/…") standing on its own, not the tail of another scheme.
  const m = /\bhttps?:\/\/[^\s<>"'«»]+/i.exec(text) ?? /(?:^|[\s(])((?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s<>"'«»]*)/i.exec(text);
  const found = m ? m[1] ?? m[0] : null;
  return found ? found.replace(/[).,;:!?¡¿]+$/, '') : null;
}

/**
 * One link in canonical form, or null if it is not a usable web address: https, no user or password in it (a trick
 * to make a link look like another site), no fragment, trackers dropped, known platforms on their main host with only
 * the parameters that name the post, no trailing slash. Cleaning a clean link gives it back unchanged.
 */
export function cleanLink(raw: string | null | undefined): string | null {
  const found = firstUrl(raw?.trim());
  if (!found) return null;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(found) ? found : `https://${found}`);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password || u.port) return null;
  let host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(host)) return null; // a name, not an IP or localhost
  const p = platformByHost(host.replace(MIRROR, ''));
  host = p ? host.replace(MIRROR, '') : host.replace(/^www\./, '');
  const params = [...u.searchParams].filter(([k]) => (p ? p.keep.includes(k) : !TRACKERS.test(k)));
  params.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const q = new URLSearchParams(params).toString();
  const path = u.pathname.replace(/\/+$/, '');
  const out = `https://${host}${path}${q ? `?${q}` : ''}`;
  return out.length <= MAX_LINK ? out : null;
}

/** Where a clean link points: a known platform, or just its host. */
export function linkSite(link: string): { platform: Platform | null; host: string } {
  const host = new URL(link).hostname;
  return { platform: platformByHost(host), host };
}

/** "Facebook", "Instagram", or the bare host for any other site. */
export const linkLabel = (link: string) => {
  const s = linkSite(link);
  return s.platform?.label ?? s.host;
};

/** Adds one link to a list: cleaned, once, at most MAX_LINKS. Says why not when it cannot. */
export function addLink(list: string[], raw: string): { list: string[]; error?: string } {
  const l = cleanLink(raw);
  if (!l) return { list, error: 'No parece un link válido. Copiá la dirección del post (empieza con https://).' };
  if (list.includes(l)) return { list, error: 'Ese link ya está.' };
  if (list.length >= MAX_LINKS) return { list, error: `Hasta ${MAX_LINKS} links por caso. Quitá alguno para sumar otro.` };
  return { list: [...list, l] };
}

/** A list as received: every link already clean, none twice, at most MAX_LINKS. */
export const validLinks = (x: unknown): x is string[] =>
  Array.isArray(x) && x.length > 0 && x.length <= MAX_LINKS && new Set(x).size === x.length &&
  x.every((l) => typeof l === 'string' && cleanLink(l) === l);

/** The platforms a case is posted on, once each, known ones first; for the small badges on a card. */
export function linkTags(c: Pick<PetCase, 'links'>): string[] {
  const tags = new Set<string>();
  for (const l of c.links ?? []) tags.add(linkSite(l).platform?.tag ?? '🔗');
  return [...tags].sort((a, b) => (a === '🔗' ? 1 : b === '🔗' ? -1 : 0));
}

type Indexed = Pick<PetCase, 'id' | 'kind' | 'links'>;
const indexes = new WeakMap<readonly Indexed[], Map<string, Indexed[]>>();

/** Kind and link → cases carrying it. Built once per case list. */
function indexOf(cases: readonly Indexed[]): Map<string, Indexed[]> {
  let idx = indexes.get(cases);
  if (!idx) {
    idx = new Map();
    for (const c of cases) {
      for (const l of c.links ?? []) {
        const k = `${c.kind} ${l}`;
        const list = idx.get(k);
        if (list) list.push(c);
        else idx.set(k, [c]);
      }
    }
    indexes.set(cases, idx);
  }
  return idx;
}

/**
 * Other cases of the same kind that carry one of this case's links: likely the same animal posted twice (two people
 * shared the same Facebook post as a lost case). A lost and a found case rarely carry the same post, so only the same
 * kind counts. Neither author can close the other's case, so this is only a note.
 */
export function sameLinkCases<T extends Indexed>(c: Indexed, cases: readonly T[]): T[] {
  if (!c.links?.length) return [];
  const idx = indexOf(cases);
  const out = new Map<string, T>();
  for (const l of c.links) for (const o of idx.get(`${c.kind} ${l}`) ?? []) if (o.id !== c.id) out.set(o.id, o as T);
  return [...out.values()];
}

/** Whether reading the clipboard can happen without a prompt (Chrome, once granted). Elsewhere a "Pegar" button asks. */
export async function clipboardReadable(): Promise<boolean> {
  try {
    if (!navigator.clipboard?.readText || !navigator.permissions) return false;
    const st = await navigator.permissions.query({ name: 'clipboard-read' as PermissionName });
    return st.state === 'granted';
  } catch {
    return false;
  }
}

/** A link on the clipboard, cleaned, or null (nothing there, no permission, not a link). */
export async function clipboardLink(): Promise<string | null> {
  try {
    return cleanLink(await navigator.clipboard.readText());
  } catch {
    return null;
  }
}
