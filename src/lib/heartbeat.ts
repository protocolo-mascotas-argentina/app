/**
 * Heartbeats: once a week the app asks the family whether they still search (lost) or still keep the animal (found).
 * "Yes" is a heartbeat: the author re-signs the case with a new version and time, and pushes its expiry forward. So a
 * heartbeat is nothing but a newer copy of the case, and it travels everywhere the case does (QR, direct link, case
 * file, request link), to phones on any version, with no change to the wire format. Others see when the family last
 * gave a sign of life (`t`), and a case nobody confirms stops travelling once its expiry passes.
 *
 * On misionmascota.org a heartbeat is a velita (publish.ts heartbeatOnSite), and a velita lit on the site, a renewal or
 * an answered check-in counts as a heartbeat here (the site's status carries `heartbeat_at`).
 *
 * The weekly question is a notification: from the service worker (Periodic Background Sync, where the browser grants
 * it) or, failing that, whenever the app is opened. The same rule (`dueCases`) runs in both: src/sw.js mirrors it.
 */
import { db, kvGet, kvSet, putCase } from './db';
import { DAY } from './geo';
import { canPublish, getPublication, heartbeatOnSite, refreshPublication, savePublication } from './publish';
import { signCase } from './wire';
import type { PetCase } from './types';

export const HB_EVERY = 7 * DAY; // ask after a week without a sign of life
export const HB_KEEP = 30 * DAY; // each heartbeat keeps the case travelling at least this long
export const SITE_EVERY = DAY; // read the site's status at most this often per case
export const PERIODIC_TAG = 'mm-latido';
const ASKED = 'hbAsked'; // kv: { [caseId]: ms of the last notification }, written by the service worker too

/** Cases the weekly question is about: my own open lost and found ones. */
export const asksAbout = (c: Pick<PetCase, 'mine' | 'src' | 'st' | 'kind'>) =>
  c.mine === 1 && c.src === 'me' && c.st === 'A' && (c.kind === 'L' || c.kind === 'F');

/** Whether the family owes a heartbeat: a week since the last signed change (an edit counts as much as a "yes"). */
export const isDue = (c: PetCase, now = Date.now()) => asksAbout(c) && now - c.t >= HB_EVERY;

/** When the case will be asked about next. */
export const nextAsk = (c: Pick<PetCase, 't'>) => c.t + HB_EVERY;

/** Expiry after a heartbeat: never shorter than it was. */
export const beatExp = (c: Pick<PetCase, 'exp'>, now = Date.now()) => Math.max(c.exp, now + HB_KEEP);

/** Due cases whose notification has not gone out in the last week, oldest sign of life first. */
export function dueCases(cases: PetCase[], asked: Record<string, number>, now = Date.now()): PetCase[] {
  return cases
    .filter((c) => isDue(c, now) && now - (asked[c.id] ?? 0) >= HB_EVERY)
    .sort((a, b) => a.t - b.t);
}

/** What the question says, per kind. */
export function wording(c: Pick<PetCase, 'kind' | 'name' | 'sp'>) {
  if (c.kind === 'L') {
    const who = c.name?.trim() || (c.sp === 'C' ? 'tu gato' : 'tu perro');
    const title = `${who.charAt(0).toUpperCase()}${who.slice(1)} volvió a casa`;
    return { question: `¿Seguís buscando a ${who}?`, yes: 'Sigo buscando', reunited: '¡Apareció!', gaveUp: 'Dejé de buscar', title, confirm: 'Sí, ¡volvió a casa! 🎉', giveUpTitle: `¿Dejaste de buscar a ${who}?`, giveUpConfirm: 'Sí, dejé de buscar' };
  }
  const who = c.name?.trim() ? `a ${c.name.trim()}` : `${c.sp === 'C' ? 'al gato' : 'al perro'} que encontraste`;
  const title = c.name?.trim() ? `${c.name.trim()} volvió con su familia` : `${c.sp === 'C' ? 'El gato' : 'El perro'} que encontraste volvió con su familia`;
  return { question: `¿Seguís cuidando ${who}?`, yes: 'Sigue conmigo', reunited: 'Volvió con su familia', gaveUp: 'Ya no está conmigo', title, confirm: 'Sí, ¡volvió con su familia! 🎉', giveUpTitle: `¿Ya no estás cuidando ${who}?`, giveUpConfirm: 'Sí, ya no está conmigo' };
}

/** The family says yes: a newer signed copy of the case with a later expiry. Then the site hears it, if it has the case. */
export async function beat(c: PetCase, opts: { site?: boolean } = {}): Promise<PetCase> {
  const now = Date.now();
  const next = await signCase({ ...c, v: c.v + 1, t: now, exp: beatExp(c, now) });
  await putCase(next);
  if (opts.site !== false && canPublish(c)) void heartbeatOnSite(c.id).catch(() => {}); // offline: flushHeartbeats retries
  return next;
}

/**
 * Housekeeping with misionmascota.org, when online: heartbeats that waited for a connection go out, and a sign of life
 * the family gave on the site (a velita, a renewal, a check-in answer) becomes a heartbeat here. Quiet.
 */
export async function flushHeartbeats(cases: PetCase[], now = Date.now()): Promise<void> {
  for (const c of cases) {
    if (!asksAbout(c) || !canPublish(c)) continue;
    const pub = await getPublication(c.id);
    if (!pub?.pet_id || pub.status === 'closed') continue;
    try {
      if (pub.beatWanted) await heartbeatOnSite(c.id);
      else if (now - (pub.checkedAt ?? 0) >= SITE_EVERY) {
        const fresh = await refreshPublication(c.id);
        await savePublication(c.id, { ...fresh, checkedAt: now });
        const site = fresh.heartbeat_at ? Date.parse(fresh.heartbeat_at) : 0;
        const cur = (await (await db()).get('cases', c.id)) ?? c;
        if (fresh.post_status === 'active' && site > cur.t && asksAbout(cur)) await beat(cur, { site: false });
      }
    } catch {
      /* next time */
    }
  }
}

export const askedMap = () => kvGet<Record<string, number>>(ASKED, {});

async function markAsked(ids: string[], now: number): Promise<void> {
  const asked = await askedMap();
  for (const id of ids) asked[id] = now;
  await kvSet(ASKED, asked);
}

/** Notification for one case: a tap opens the question; the buttons answer it. Same shape as the service worker's. */
export function notice(c: PetCase) {
  const w = wording(c);
  const at = `./#/caso/${encodeURIComponent(c.id)}`;
  return {
    title: w.question,
    opts: {
      body: c.kind === 'L'
        ? 'Confirmalo para que tu caso siga viajando entre teléfonos y activo en misionmascota.org.'
        : 'Confirmalo para que el caso siga viajando y su familia lo pueda encontrar.',
      icon: './icons/icon-192.png',
      tag: `latido:${c.id}`,
      data: { url: `${at}?latido=1`, actions: { sigo: `${at}?latido=sigo`, no: `${at}?latido=no` } },
      actions: [{ action: 'sigo', title: w.yes }, { action: 'no', title: c.kind === 'L' ? w.reunited : w.gaveUp }],
    },
  };
}

/**
 * Sends the weekly question for due cases, at most one per case a week. Runs when the app opens or comes back,
 * for phones where the service worker gets no periodic wake-up (iPhone, browsers that do not grant it).
 */
export async function askDue(cases: PetCase[], now = Date.now()): Promise<number> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return 0;
  const due = dueCases(cases, await askedMap(), now).slice(0, 3);
  if (!due.length) return 0;
  const reg = await navigator.serviceWorker?.getRegistration();
  for (const c of due) {
    const { title, opts } = notice(c);
    if (reg) await reg.showNotification(title, opts as NotificationOptions);
    else new Notification(title, { ...opts, actions: undefined } as NotificationOptions); // buttons need the service worker
  }
  await markAsked(due.map((c) => c.id), now);
  return due.length;
}

/**
 * Asks the browser to wake the service worker about once a day, so the question arrives with the app closed.
 * Chrome on Android grants it to installed apps; elsewhere this does nothing and askDue covers it.
 */
export async function registerPeriodic(): Promise<boolean> {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
    const reg = (await navigator.serviceWorker?.getRegistration()) as (ServiceWorkerRegistration & { periodicSync?: { register(tag: string, o: { minInterval: number }): Promise<void> } }) | undefined;
    if (!reg?.periodicSync) return false;
    const st = await navigator.permissions.query({ name: 'periodic-background-sync' as PermissionName });
    if (st.state !== 'granted') return false;
    await reg.periodicSync.register(PERIODIC_TAG, { minInterval: DAY / 2 });
    return true;
  } catch {
    return false;
  }
}
