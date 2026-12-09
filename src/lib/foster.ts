import { kvGet, kvSet } from './db';
import { DAY, daysBetween } from './geo';
import type { PetCase } from './types';

/**
 * Fostering (docs/roles.md): on a found case the keeper can say until when they can keep the animal and whether it
 * needs a new home should no family turn up. Both travel in the foster record (wire.ts fosterTuple). Only the keeper
 * sets them; after ADOPT_AFTER days without a family the app asks whether it needs a home.
 */
export const KEEP_SOON = 7; // days: a foster date this close counts as urgent for volunteers
export const ADOPT_AFTER = 30; // days since it was found before the app asks "¿Busca hogar?"
export const ADOPT_AGAIN = 30 * DAY; // a "no" holds this long before asking again

const dm = (d: string) => `${+d.slice(8, 10)}/${+d.slice(5, 7)}`;

/** Days left in the foster, negative once past; null with no date or not a found case. */
export const keepDays = (c: Pick<PetCase, 'kind' | 'keep'>, today: string): number | null =>
  c.kind === 'F' && c.keep ? daysBetween(today, c.keep) : null;

/** "Tránsito hasta el 20/12 (quedan 3 días)", "Tránsito hasta hoy", "Tránsito vencido el 2/12"; null without a date. */
export function keepLabel(c: Pick<PetCase, 'kind' | 'keep'>, today: string): string | null {
  const d = keepDays(c, today);
  if (d == null || !c.keep) return null;
  if (d < 0) return `Tránsito vencido el ${dm(c.keep)}`;
  if (d === 0) return 'Tránsito hasta hoy';
  return `Tránsito hasta el ${dm(c.keep)}${d <= KEEP_SOON ? ` (queda${d === 1 ? ' 1 día' : `n ${d} días`})` : ''}`;
}

/** Whether a found case's foster ends within KEEP_SOON days (or already ended) while still open. */
export const keepSoon = (c: Pick<PetCase, 'kind' | 'keep' | 'st'>, today: string) => {
  const d = keepDays(c, today);
  return c.st === 'A' && d != null && d <= KEEP_SOON;
};

export type AdoptNo = Record<string, number>; // case id → when the keeper said "not yet"

export const loadAdoptNo = () => kvGet<AdoptNo>('adoptNo', {});
export const saveAdoptNo = (a: AdoptNo) => kvSet('adoptNo', { ...a });

/** Whether to ask the keeper "¿Busca hogar?": my open found case, a month without a family, not flagged, not declined lately. */
export function adoptDue(c: PetCase, no: AdoptNo, today: string, now = Date.now()): boolean {
  return (
    c.mine === 1 && c.src === 'me' && c.kind === 'F' && c.st === 'A' && !c.adopt &&
    daysBetween(c.date, today) >= ADOPT_AFTER && now - (no[c.id] ?? 0) >= ADOPT_AGAIN
  );
}
