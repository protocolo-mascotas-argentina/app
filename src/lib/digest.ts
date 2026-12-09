import { kvGet, kvSet } from './db';
import { inArea } from './needs';
import { keepSoon } from './foster';
import { today } from './geo';
import type { Interest, PetCase } from './types';

/**
 * A volunteer's daily summary (docs/roles.md). Following up to 200 cases, a notice per comparison would bury them, so
 * comparisons on cases they follow (not their own) wait here, and once a day, the first time the app runs after 9:00,
 * one notice sums them up with the new cases in their zone. Only a very strong comparison (≥ URGENT) or another
 * phone's "Puede ser" on a case they follow still notifies at once.
 */
export const URGENT = 90;
export const DIGEST_HOUR = 9;

export interface DigestState {
  last: number; // when the last summary went out (or was started)
  pending: number; // comparisons waiting for it
}

export const loadDigest = () => kvGet<DigestState>('digest', { last: 0, pending: 0 });
const saveDigest = (s: DigestState) => kvSet('digest', { ...s });

/** Whether a followed case's comparison goes out at once instead of waiting for the summary. */
export const urgent = (m: { score: number; rank?: number; voted?: 1 }) => !!m.voted || Math.max(m.score, m.rank ?? 0) >= URGENT;

/** Today's summary time, local clock. */
const slot = (now: number) => {
  const d = new Date(now);
  d.setHours(DIGEST_HOUR, 0, 0, 0);
  return d.getTime();
};

/** Due once per day, from 9:00 on, if the last one went out before today's 9:00. */
export const digestDue = (last: number, now: number) => now >= slot(now) && last < slot(now);

export async function queueDigest(n: number) {
  if (n <= 0) return;
  const s = await loadDigest();
  await saveDigest({ ...s, pending: s.pending + n });
}

/** Open lost and found cases of others that reached this phone since `since`, in the zone. */
export const newInArea = (cases: PetCase[], area: Interest | null, since: number) =>
  cases.filter((c) => !c.mine && c.st === 'A' && c.kind !== 'S' && c.rx > since && inArea(c, area)).length;

/** Open found cases in the zone whose foster ends within a week: their keepers are running out of time. */
export const keepingSoon = (cases: PetCase[], area: Interest | null, now: number) =>
  cases.filter((c) => !c.mine && keepSoon(c, today(new Date(now))) && inArea(c, area)).length;

export function digestText(pending: number, fresh: number, soon = 0): string | null {
  const parts: string[] = [];
  if (pending) parts.push(pending === 1 ? '1 comparación nueva en los casos que seguís' : `${pending} comparaciones nuevas en los casos que seguís`);
  if (fresh) parts.push(fresh === 1 ? '1 caso nuevo en tu zona' : `${fresh} casos nuevos en tu zona`);
  if (soon) parts.push(soon === 1 ? '1 tránsito por vencer' : `${soon} tránsitos por vencer`);
  return parts.length ? parts.join(' · ') : null;
}

/**
 * Sends the summary when due. The first run ever only starts the clock. Returns the text sent, if any; without
 * notification permission the caller shows it in the app instead.
 */
export async function runDigest(cases: PetCase[], area: Interest | null, now = Date.now()): Promise<string | null> {
  const s = await loadDigest();
  if (!digestDue(s.last, now)) return null;
  const text = s.last ? digestText(s.pending, newInArea(cases, area, s.last), keepingSoon(cases, area, now)) : null;
  await saveDigest({ last: now, pending: 0 });
  if (!text) return null;
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    const reg = await navigator.serviceWorker?.getRegistration();
    const opts = { body: text, icon: './icons/icon-192.png', tag: 'digest', data: { url: './#/' } };
    if (reg) await reg.showNotification('Resumen del día', opts);
    else new Notification('Resumen del día', opts);
  }
  return text;
}
