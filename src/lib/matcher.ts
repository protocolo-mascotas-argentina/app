import type { Fresh, MatchRow } from './types';
import { getCase, kvGet } from './db';
import { queueDigest, urgent } from './digest';
import type { Settings } from './settings';
import { KIND, SPECIES } from './vocab';
import { countMatches } from './stats';

let worker: Worker | null = null;
let running: Promise<MatchRow[]> | null = null;

/** Runs matching in the worker. Calls made while it runs share the same run. */
export function runMatching(): Promise<MatchRow[]> {
  running ??= new Promise<MatchRow[]>((resolve) => {
    worker ??= new Worker(new URL('./match.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => resolve(e.data.fresh as MatchRow[]);
    worker.onerror = () => resolve([]);
    worker.postMessage('run');
  }).finally(() => (running = null));
  return running.then(async (fresh) => {
    void countMatches(fresh.length);
    if (fresh.length) await notify(fresh);
    return fresh;
  });
}

/**
 * Notices for fresh comparisons. A volunteer hears at once only about their own cases and urgent ones on cases they
 * follow; the rest wait for the daily summary (lib/digest.ts).
 */
async function notify(fresh: Fresh[]) {
  const volunteer = !!(await kvGet<Partial<Settings>>('settings', {})).volunteer;
  const now: Fresh[] = [];
  let later = 0;
  for (const m of fresh) {
    if (!volunteer || urgent(m) || (await getCase(m.a))?.mine) now.push(m);
    else later++;
  }
  await queueDigest(later);
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const reg = await navigator.serviceWorker?.getRegistration();
  for (const m of now.slice(0, 3)) {
    const b = await getCase(m.b);
    if (!b) continue;
    const n = m.uo ?? 0;
    const title = m.voted ? `${n === 1 ? 'Alguien cree' : `${n} personas creen`} que puede ser (${m.score}%)` : `Comparación para revisar (${m.score}%)`;
    const body = `${SPECIES[b.sp]} ${KIND[b.kind].toLowerCase()} · ${m.reasons.slice(0, 2).join(', ')}`;
    const opts = { body, icon: './icons/icon-192.png', tag: `${m.a}|${m.b}`, data: { url: `./#/caso/${m.a}` } };
    if (reg) await reg.showNotification(title, opts);
    else new Notification(title, opts);
  }
}
