import { kvGet, kvSet } from './db';
import type { Interest } from './types';
import { LIST_DEFAULTS, type ListPrefs } from './arrange';
import type { Theme } from './theme';

export interface Settings {
  area: { mode: 'all' | 'radius' | 'province'; lat?: number; lng?: number; r: number; state?: string };
  stun: boolean; // public STUN lets WebRTC work across networks; off = local network only
  qrPhotos: boolean; // send thumbnails over animated QR (slower)
  hdPhotos: boolean; // receive and keep HD photos from other phones (direct connection only)
  fps: number;
  importDays: number;
  lastImport: number;
  view: 'list' | 'grid'; // case lists: compact rows or big photos
  introSeen: number; // when the first-run intro was finished and its risks accepted; 0 = show it
  autoImport: ImportPreset; // background import from misionmascota.org when online and due
  list: ListPrefs; // home list order and filters
  theme: Theme; // light, dark or follow the system
  minScore: number; // comparisons below this rank (%) are not shown nor counted
  relay: boolean; // also pass knocks through misionmascota.org (lib/relay.ts); off = phone to phone only
  sightings: boolean; // send my seen cases to misionmascota.org as sightings (lib/sightings.ts)
  spread: boolean; // send all carry receipts I hold to misionmascota.org (lib/spread.ts); off = only those about my cases
  mapTiles: boolean; // draw OpenStreetMap tiles under the maps; off = dots on a plain ground, nothing fetched
  volunteer: boolean; // volunteer mode (docs/roles.md): the only role that is chosen; family and keeper come from my cases
  stats: boolean; // send daily usage statistics to misionmascota.org (lib/stats.ts, docs/stats.md)
  seekFor: string; // which of my open lost/found cases Home's list serves (lib/roles.ts): an id, 'all' for none, '' = auto
}

export type ImportPreset = 'off' | 'small' | 'big';

/**
 * Auto-import presets. small: around me, a month back, refreshed daily (light on data).
 * big: whole country, four months back, refreshed every three days (more cases to carry and share).
 */
export const IMPORT_PRESETS: Record<Exclude<ImportPreset, 'off'>, { days: number; every: number; near: boolean; r: number }> = {
  small: { days: 30, every: 86400000, near: true, r: 30 },
  big: { days: 120, every: 3 * 86400000, near: false, r: 50 },
};

export const DEFAULTS: Settings = {
  area: { mode: 'all', r: 50 },
  stun: true,
  qrPhotos: false,
  hdPhotos: true,
  fps: 6,
  importDays: 60,
  lastImport: 0,
  view: 'list',
  introSeen: 0,
  autoImport: 'off',
  list: LIST_DEFAULTS,
  theme: 'system',
  minScore: 82,
  relay: true,
  sightings: true,
  spread: true,
  mapTiles: true,
  volunteer: false,
  seekFor: '',
  stats: true,
};

export async function loadSettings(): Promise<Settings> {
  const s = await kvGet<Partial<Settings>>('settings', {});
  return { ...DEFAULTS, ...s, area: { ...DEFAULTS.area, ...s.area }, list: { ...DEFAULTS.list, ...s.list } };
}

export const saveSettings = (s: Settings) => kvSet('settings', $clone(s));

function $clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

export function interestOf(s: Settings): Interest | null {
  const a = s.area;
  if (a.mode === 'radius' && a.lat != null && a.lng != null) return { lat: a.lat, lng: a.lng, r: a.r, state: a.state };
  if (a.mode === 'province' && a.state) return { state: a.state };
  return null;
}

export const iceServers = (s: Settings): RTCIceServer[] =>
  s.stun ? [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] : [];
