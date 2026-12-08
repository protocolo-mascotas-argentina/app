import { kvGet, kvSet } from './db';

/**
 * Contact channels. Public ones travel with the case to every phone that gets it and cannot be taken back.
 * Private ones never leave this phone: a finder reaches the owner with a knock through the app, and the owner
 * decides, knock by knock, which private channel to reveal to that one person.
 *
 * On the wire the public list is plain text in the case's signed contact slot, e.g. "IG @luna · MMN luna22",
 * so older phones and case files opened without the app still show something readable.
 */
export type ChannelType = 'ig' | 'mmn' | 'mail' | 'tel' | 'other';

export interface Channel {
  type: ChannelType;
  value: string;
}

export interface Channels {
  pub: Channel[];
  priv: Channel[];
}

export const CHANNEL_TYPES: Record<ChannelType, { label: string; tag: string; placeholder: string; input: string }> = {
  ig: { label: 'Instagram', tag: 'IG', placeholder: '@usuario', input: 'text' },
  mmn: { label: 'Usuario de misionmascota.org', tag: 'MMN', placeholder: 'usuario', input: 'text' },
  mail: { label: 'Email', tag: 'Email', placeholder: 'nombre@correo.com', input: 'email' },
  tel: { label: 'Teléfono / WhatsApp', tag: 'Tel', placeholder: '+54 9 11 1234 5678', input: 'tel' },
  other: { label: 'Otro', tag: '', placeholder: 'Cómo encontrarte', input: 'text' },
};
export const TYPE_ORDER: ChannelType[] = ['ig', 'mmn', 'mail', 'tel', 'other'];

export const SEP = ' · ';
export const MAX_CONTACT = 200; // the signed contact slot
export const MAX_CHANNELS = 6;

/** Cleans what the person typed. Returns the value to keep, or an error to show. */
export function normalize(type: ChannelType, raw: string): { value: string } | { error: string } {
  const s = raw.trim().replace(/\s+/g, ' ');
  if (!s) return { error: 'Escribí el dato' };
  if (s.includes('·')) return { error: 'No uses el carácter «·»' };
  switch (type) {
    case 'ig': {
      const h = s.replace(/^(?:https?:\/\/)?(?:www\.)?instagram\.com\//i, '').replace(/[/?].*$/, '').replace(/^@/, '');
      return /^[A-Za-z0-9._]{1,30}$/.test(h) ? { value: '@' + h } : { error: 'Usuario de Instagram no válido' };
    }
    case 'mmn':
      return /^[A-Za-z0-9._-]{2,40}$/.test(s) ? { value: s } : { error: 'Usuario no válido (letras, números, . _ -)' };
    case 'mail':
      return /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(s) ? { value: s.toLowerCase() } : { error: 'Email no válido' };
    case 'tel': {
      const digits = s.replace(/\D/g, '');
      return /^\+?[\d\s()-]+$/.test(s) && digits.length >= 6 && digits.length <= 15 ? { value: s } : { error: 'Teléfono no válido' };
    }
    case 'other':
      return s.length <= 100 ? { value: s } : { error: 'Hasta 100 caracteres' };
  }
}

/** One channel as text: "IG @luna". */
export const format = (c: Channel) => (CHANNEL_TYPES[c.type].tag ? `${CHANNEL_TYPES[c.type].tag} ${c.value}` : c.value);

export const serialize = (list: Channel[]): string | null => (list.length ? list.map(format).join(SEP) : null);

const BY_TAG = new Map(TYPE_ORDER.filter((t) => CHANNEL_TYPES[t].tag).map((t) => [CHANNEL_TYPES[t].tag, t]));

/** Reads a contact slot back into channels. Text without a known tag is "other". */
export function parse(s: string | null): Channel[] {
  if (!s) return [];
  return s
    .split(SEP)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const m = /^(\S+) (.+)$/.exec(p);
      const type = m && BY_TAG.get(m[1]);
      if (type) {
        const n = normalize(type, m![2]);
        if ('value' in n) return { type, value: n.value };
      }
      return { type: 'other' as const, value: p };
    });
}

export const sameChannel = (a: Channel, b: Channel) => a.type === b.type && a.value === b.value;

/** Where tapping a channel goes, if anywhere. */
export function href(c: Channel): string | null {
  switch (c.type) {
    case 'ig':
      return `https://www.instagram.com/${encodeURIComponent(c.value.slice(1))}/`;
    case 'mail':
      return `mailto:${c.value}`;
    case 'tel': {
      const d = c.value.replace(/\D/g, '');
      return `https://wa.me/${d}`;
    }
    default:
      return null;
  }
}

/** True if the text looks like it carries a phone number (for the warning on public channels). */
export const looksLikePhone = (s: string) => (s.match(/\d/g)?.length ?? 0) >= 8;

// ── this phone's profile ─────────────────────────────────────

const clean = (x: unknown): Channel[] =>
  Array.isArray(x)
    ? x
        .filter((c): c is Channel => !!c && typeof c.value === 'string' && TYPE_ORDER.includes(c.type))
        .slice(0, MAX_CHANNELS)
        .map((c) => ({ type: c.type, value: c.value }))
    : [];

export async function loadChannels(): Promise<Channels> {
  const s = await kvGet<Partial<Channels>>('channels', {});
  return { pub: clean(s.pub), priv: clean(s.priv) };
}

export const saveChannels = (c: Channels) => kvSet('channels', { pub: clean(c.pub), priv: clean(c.priv) });

export const importChannels = (x: unknown) => {
  const c = (x ?? {}) as Partial<Channels>;
  return { pub: clean(c.pub), priv: clean(c.priv) };
};
