import { allCases, changed, db, onChange, purgeExpired, putCase } from './db';
import { identity } from './identity';
import { applyTheme } from './theme';
import { loadSettings, saveSettings, interestOf, DEFAULTS, IMPORT_PRESETS, type ImportPreset, type Settings } from './settings';
import { here } from './geo';
import { importMM } from './mm';
import { runMatching } from './matcher';
import type { MatchRow, PetCase } from './types';
import { castVote, gcVotes, pairKey, tally, type Tally, type Val } from './votes';
import { forMe, gcKnocks, type Knock } from './knocks';
import { loadChannels, saveChannels, type Channels } from './contact';
import { myBoxRecord } from './box';
import { sameBytes } from './wire';
import { loadChecked, pruneChecked, saveChecked, type Checked } from './checked';
import { dropLinkedImports, flushCloses } from './publish';
import { askDue, beatExp, flushHeartbeats, registerPeriodic } from './heartbeat';
import { linkedImportIds } from './linked';
import { syncRelay } from './relay';
import { flushSightings } from './sightings';
import { loadTrack, NOTE_MAX, pruneTrack, saveTrack, type Track, type TrackStatus } from './track';
import { runDigest, urgent } from './digest';
import { setWatch, MAX_WATCH } from './follow';
import { loadAdoptNo, saveAdoptNo, type AdoptNo } from './foster';
import { signCase } from './wire';
import { loadContacts, saveContacts, withContact, type Contact, type Contacts } from './contacts';
import { blockedKeys, unblockSender } from './knocks';
import { blockAuthor } from './provenance';
import { enforceTombs, pullTombs } from './moderation';
import { gcBundles } from './receipts';
import { gcReunions, loadDeclined, loadReunions, type Reunion } from './reunions';
import { syncSpread } from './spread';
import { countOpen, countVote, markTold, setStatsOn, syncStats, useSettings, wasTold } from './stats';
import { creditReunions, gcCarries, loadCarries, type Carry } from './carries';
import { loadReach, pullReach, tellMilestones, type Reach } from './reach';
import { fetchMyAtt, gcAtts } from './attest';

/** App-wide state. Cases live in IndexedDB; this is the in-memory view the screens read. */
export const app = $state({
  ready: false,
  pk: '',
  cases: [] as PetCase[],
  matches: [] as MatchRow[],
  votes: new Map() as Map<string, Tally>, // community votes per pair key
  knocks: [] as Knock[], // knocks and replies held on this phone
  channels: { pub: [], priv: [] } as Channels, // my contact channels
  settings: DEFAULTS as Settings,
  checked: {} as Checked, // cases I marked as already looked at, by id
  track: {} as Track, // my status and note per followed case (volunteers), by id
  adoptNo: {} as AdoptNo, // my found cases whose "¿Busca hogar?" I answered "not yet", by id
  contacts: {} as Contacts, // names, trust and validation I keep per key (contacts.ts)
  blocked: new Set() as Set<string>, // keys I blocked (knocks.ts, provenance.ts)
  reunions: [] as Reunion[], // co-signed reunion records held here (reunions.ts)
  carries: [] as Carry[], // co-signed carry receipts held here (carries.ts)
  reach: {} as Record<string, Reach>, // phones holding each of my open cases, last complete week (reach.ts)
  reunionNo: [] as string[], // pairs whose "¿confirmás?" I answered no
  statsTold: true, // the one-time notice about usage statistics was shown (stats.ts); false shows the Home card
  toast: '',
  toastAction: null as null | { label: string; run: () => void },
  update: null as null | (() => void),
  online: navigator.onLine,
  fail: '' as '' | 'blocked' | 'slow' | 'error',
  failDetail: '',
});

let toastTimer: ReturnType<typeof setTimeout>;
export function toast(msg: string, ms = 3500, action: { label: string; run: () => void } | null = null) {
  app.toast = msg;
  app.toastAction = action;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    app.toast = '';
    app.toastAction = null;
  }, ms);
}

export function dismissToast() {
  clearTimeout(toastTimer);
  app.toast = '';
  app.toastAction = null;
}

export async function reload() {
  const d = await db();
  const [cases, matches, votes, knocks, contacts, blocked, reunions, reunionNo, carries] = await Promise.all([allCases(), d.getAll('matches'), d.getAll('votes'), d.getAll('knocks'), loadContacts(), blockedKeys(), loadReunions(), loadDeclined(), loadCarries()]);
  app.reunions = reunions;
  app.carries = carries;
  app.reunionNo = reunionNo;
  app.contacts = contacts;
  app.blocked = new Set(blocked);
  const linked = linkedImportIds(cases); // the site's copy of a phone case published there: same animal, shown once
  const shown = linked.size ? cases.filter((c) => !linked.has(c.id) || c.mine) : cases;
  shown.sort((a, b) => (b.date < a.date ? -1 : b.date > a.date ? 1 : b.t - a.t));
  app.cases = shown;
  app.matches = matches;
  app.votes = tally(votes, app.pk);
  app.knocks = knocks.sort((a, b) => a.t - b.t);
  void creditReunions(app.pk, carries, cases, (text) => toast(text, 6000)); // cases I helped move that went home
}

/** Puts my box record on my cases that lack it, so others can knock. Not a new version: the record is signed apart. */
async function boxOnMyCases() {
  const rec = await myBoxRecord();
  const d = await db();
  let n = 0;
  for (const c of await d.getAllFromIndex('cases', 'mine', 1)) {
    if (c.au !== rec.au || (c.bx && sameBytes(c.bx, rec.bx))) continue;
    await d.put('cases', { ...c, bx: rec.bx, bsig: rec.bsig });
    n++;
  }
  if (n) changed();
}

export async function setChannels(ch: Channels) {
  app.channels = ch;
  await saveChannels(ch);
}

let rematch: ReturnType<typeof setTimeout>;
/** Reloads now, re-runs matching shortly after (many changes in a row run it once). */
function onDbChange() {
  void reload();
  clearTimeout(rematch);
  rematch = setTimeout(() => runMatching().then(reload), 400);
}

/**
 * The database is newer than this code: the service worker served an old cached build while a newer one already
 * upgraded the data (a hard reload, another tab). The waiting worker never takes over, since the update banner needs
 * a running app. Drop the worker and its app cache and reload from the network; the data stays. Once per minute at most.
 */
async function dropStaleBuild(): Promise<boolean> {
  const KEY = 'mm-stale-reload';
  if (Date.now() - Number(sessionStorage.getItem(KEY) || 0) < 60000) return false;
  sessionStorage.setItem(KEY, String(Date.now()));
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations()) ?? [];
    await Promise.all(regs.map((r) => r.unregister()));
    await Promise.all((await caches.keys()).filter((k) => k.startsWith('mm-')).map((k) => caches.delete(k)));
  } catch {
    /* reload anyway */
  }
  location.reload();
  return true;
}

/** Start-up never hangs silently: a blocked database, a slow start or an error each show a screen saying what to do. */
export async function start() {
  addEventListener('online', () => ((app.online = true), void pullTombs(), void fetchMyAtt(), void autoImport(), void flushCloses(app.cases), void flushHeartbeats(app.cases), void relay(), void sightings(), void spread(), void stats()));
  // Back in the foreground: the weekly question, for phones whose service worker is not woken in the background,
  // and knocks waiting on misionmascota.org.
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && app.ready && (void askDue(app.cases), void relay(), void digest(), void countOpen(), void stats()));
  addEventListener('offline', () => (app.online = false));
  addEventListener('mm-db-blocked', () => !app.ready && (app.fail = 'blocked'));
  const slow = setTimeout(() => !app.ready && !app.fail && (app.fail = 'slow'), 12000);
  try {
    const [{ pk }, settings, channels, checked, track, adoptNo] = await Promise.all([identity(), loadSettings(), loadChannels(), loadChecked(), loadTrack(), loadAdoptNo()]);
    app.adoptNo = adoptNo;
    app.pk = pk;
    app.settings = settings;
    applyTheme(settings.theme);
    app.channels = channels;
    useSettings(() => app.settings);
    await setStatsOn(settings.stats).catch((e) => console.warn('stats switch failed', e));
    app.statsTold = await wasTold();
    app.reach = (await loadReach().catch(() => null))?.reach ?? {};
    await purgeExpired().catch((e) => console.warn('purge failed', e)); // housekeeping must not stop the app
    await gcVotes().catch((e) => console.warn('vote cleanup failed', e));
    await gcKnocks().catch((e) => console.warn('knock cleanup failed', e));
    await boxOnMyCases().catch((e) => console.warn('box record failed', e));
    await dropLinkedImports().catch((e) => console.warn('linked import cleanup failed', e));
    await enforceTombs().catch((e) => console.warn('moderation cleanup failed', e));
    const held = await allCases();
    await gcBundles(new Set(held.map((c) => c.au))).catch((e) => console.warn('bundle cleanup failed', e));
    await gcReunions(new Set(held.map((c) => c.id))).catch((e) => console.warn('reunion cleanup failed', e));
    await gcCarries(new Set(held.map((c) => c.id))).catch((e) => console.warn('carry cleanup failed', e));
    await gcAtts(new Set(held.map((c) => c.au))).catch((e) => console.warn('attestation cleanup failed', e));
    await reload();
    app.checked = pruneChecked(checked, app.cases.map((c) => c.id));
    if (Object.keys(app.checked).length !== Object.keys(checked).length) await saveChecked(app.checked);
    app.track = pruneTrack(track, app.cases.map((c) => c.id));
    if (Object.keys(app.track).length !== Object.keys(track).length) await saveTrack(app.track);
  } catch (e) {
    if ((e as Error)?.name === 'VersionError' && (await dropStaleBuild())) return; // reloading
    app.fail = 'error';
    app.failDetail = (e as Error)?.message ?? String(e);
    console.error('start failed', e);
    return;
  } finally {
    clearTimeout(slow);
  }
  app.fail = ''; // e.g. the other window was closed and the upgrade went through
  app.ready = true;
  onChange(onDbChange);
  void countOpen(); // the app ran today (stats.ts)
  void navigator.storage?.persist?.();
  void runMatching().then(reload);
  setTimeout(() => void autoImport(), 3000); // after first paint, so start-up stays quick
  if (app.online) setTimeout(() => void flushCloses(app.cases).then(() => flushHeartbeats(app.cases)).then(() => relay()).then(() => sightings()).then(() => spread()).then(() => stats()), 5000); // closes and heartbeats made offline reach misionmascota.org
  setTimeout(() => void askDue(app.cases).then(() => registerPeriodic()), 6000); // the weekly question
  setTimeout(() => void digest(), 8000); // a volunteer's daily summary
  setInterval(() => document.visibilityState === 'visible' && void relay(), 5 * 60_000); // knocks on misionmascota.org while the app stays open
  if (app.online) setTimeout(() => (void pullTombs(), void fetchMyAtt()), 7000); // removals, at most every 6 h; my site attestation, weekly
  setInterval(() => document.visibilityState === 'visible' && void pullTombs(), 30 * 60_000);
  // Without a built-in QR reader (iPhone), fetch the bundled one while idle so scanning works offline later.
  if (!('BarcodeDetector' in globalThis)) setTimeout(() => import('./qrscan').then((m) => m.getDetector()), 4000);
}

export async function updateSettings(patch: Partial<Settings>) {
  app.settings = { ...app.settings, ...patch };
  if (patch.theme) applyTheme(patch.theme);
  await saveSettings(app.settings);
  if (patch.minScore != null) onDbChange(); // the worker stores matches from the new threshold up
  if (patch.relay) void relay(true); // just turned on: hand over what is waiting and fetch what arrived
  if (patch.sightings) void sightings(); // just turned on: send the seen cases waiting
  if (patch.stats !== undefined) {
    await setStatsOn(patch.stats); // off forgets the stats ID, counters, queue and reach
    if (!patch.stats) app.reach = {};
    if (patch.stats) void countOpen();
  }
}

/**
 * Offers volunteer mode (docs/roles.md) with the toast that says msg: after a seen case, or when my last open lost or
 * found case closes. Nothing when already a volunteer.
 */
export function offerVolunteer(msg: string) {
  if (app.settings.volunteer) return toast(msg);
  toast(`${msg} ¿Querés ayudar con otros casos?`, 9000, {
    label: 'Quiero ayudar',
    run: () => void updateSettings({ volunteer: true, seekFor: '' }).then(() => toast('Modo voluntario activado. Podés apagarlo en Ajustes.')),
  });
}

/** A volunteer's daily summary, when due (lib/digest.ts). Shown in the app too, since a notice may not be allowed. */
export async function digest() {
  if (!app.ready || !app.settings.volunteer) return;
  const text = await runDigest(app.cases, interestOf(app.settings));
  if (text) toast(`Resumen del día: ${text}`, 8000);
}

export const trackOf = (id: string) => app.track[id] ?? null;

/**
 * The keeper flags (or unflags) a found case as needing a new home: a new signed version, which also counts as a sign
 * of life, so it pushes the expiry forward like a heartbeat.
 */
export async function setAdopt(c: PetCase, on: boolean) {
  const now = Date.now();
  await putCase(await signCase({ ...c, adopt: on ? 1 : null, v: c.v + 1, t: now, exp: beatExp(c, now) }));
  if (!on) return;
  delete app.adoptNo[c.id];
  await saveAdoptNo($state.snapshot(app.adoptNo));
}

/**
 * Replaces the links of one of my cases (links.ts): a new signed version. Not a sign of life on its own: adding a
 * link says nothing about whether the family still searches, so the expiry stays.
 */
export async function setLinks(c: PetCase, links: string[]): Promise<PetCase> {
  const signed = await signCase({ ...$state.snapshot(c) as PetCase, links: links.length ? links : null, v: c.v + 1, t: Date.now() });
  await putCase(signed);
  return signed;
}

/** "Not yet" to "¿Busca hogar?": asked again in a month. */
export async function declineAdopt(id: string) {
  app.adoptNo[id] = Date.now();
  await saveAdoptNo($state.snapshot(app.adoptNo));
}

/**
 * Sets my status and/or note on a case. A status also follows the case (within the cap), since tracking a case
 * means hearing about its comparisons. Clearing both drops the entry.
 */
export async function setTrack(id: string, patch: { s?: TrackStatus | null; n?: string }) {
  const prev = app.track[id] ?? { s: null, n: '', t: 0 };
  const next = { s: patch.s !== undefined ? patch.s : prev.s, n: (patch.n ?? prev.n).slice(0, NOTE_MAX), t: Date.now() };
  if (next.s || next.n) app.track[id] = next;
  else delete app.track[id];
  await saveTrack($state.snapshot(app.track));
  const c = caseById(id);
  if (patch.s && c && !c.mine && !c.watch && !(await setWatch([id], true)).length) {
    toast(`Ya seguís ${MAX_WATCH} casos, el máximo. Dejá de seguir alguno para sumar este.`, 5000);
  }
}

/** My seen cases to misionmascota.org as sightings, unless turned off in Ajustes or the site does not take them. */
export async function sightings(cases: PetCase[] = app.cases) {
  if (!app.ready || !app.settings.sightings) return 0;
  return flushSightings(cases, app.settings.sightings);
}

/** Carry receipts to misionmascota.org (lib/spread.ts): always those about my cases, all of them with the setting on. */
export async function spread(force = false) {
  if (!app.ready) return 0;
  return syncSpread(app.settings.spread, app.pk, force);
}

/** Daily usage statistics to misionmascota.org (lib/stats.ts), unless turned off in Ajustes. */
export async function stats(force = false) {
  if (!app.ready || !app.settings.stats) return 0;
  const sent = await syncStats(force);
  void reach(force);
  return sent;
}

/** How many phones hold my open cases (lib/reach.ts), once a day with the stats; tells new milestones. */
async function reach(force = false) {
  if (!app.ready || !app.settings.stats || !navigator.onLine) return;
  try {
    const r = await pullReach(app.cases, force);
    if (!r || !app.settings.stats) return;
    app.reach = r.reach;
    await tellMilestones(r.reach, app.cases, (text) => toast(text, 6000));
  } catch (e) {
    console.warn('reach failed', e);
  }
}

/** The one-time notice about usage statistics was seen (intro or Home card): from now on they may be sent. */
export async function statsSeen() {
  await markTold();
  app.statsTold = true;
  void stats(true);
}

/** Knocks through misionmascota.org, when this phone opted in (Ajustes) and the site carries them. Toasts what arrived. */
export async function relay(force = false) {
  if (!app.ready || !app.settings.relay) return { sent: 0, got: 0 };
  const r = await syncRelay(app.settings.relay, force);
  if (r.got) toast(r.got === 1 ? 'Te llegó un aviso por misionmascota.org' : `Te llegaron ${r.got} avisos por misionmascota.org`, 5000);
  return r;
}

/**
 * Picks an auto-import preset and sets the zone and days it implies. small asks for the location;
 * if it is refused the zone stays as it was. Runs the first import at once when online.
 */
export async function setImportPreset(p: ImportPreset) {
  if (p === 'off') return updateSettings({ autoImport: 'off' });
  const pr = IMPORT_PRESETS[p];
  let area = app.settings.area;
  if (!pr.near) area = { ...area, mode: 'all' };
  else {
    try {
      const at = await here();
      area = { ...area, mode: 'radius', lat: at.lat, lng: at.lng, r: pr.r };
    } catch (e) {
      toast(`${(e as Error).message}: se importa según tu zona en Ajustes`, 5000);
    }
  }
  await updateSettings({ autoImport: p, importDays: pr.days, area, lastImport: 0 });
  void autoImport();
}

let importing = false;
/** Imports in the background when a preset is on, the phone is online and the last import is old enough. */
export async function autoImport() {
  const p = app.settings.autoImport;
  if (!app.ready || importing || p === 'off' || !navigator.onLine) return;
  if (Date.now() - app.settings.lastImport < IMPORT_PRESETS[p].every) return;
  importing = true;
  try {
    const r = await importMM({ days: app.settings.importDays, interest: interestOf(app.settings) }, () => {});
    await updateSettings({ lastImport: Date.now() });
    if (r.added) toast(`Importados ${r.added} casos nuevos de misionmascota.org`);
  } catch (e) {
    console.warn('auto import failed', e); // retried on the next start or reconnect
  } finally {
    importing = false;
  }
}

export const isChecked = (id: string) => id in app.checked;
export const checkedCount = () => Object.keys(app.checked).length;

/** Marks a case as already looked at, or clears the mark. The screen updates at once; the store follows. */
export async function setChecked(id: string, on: boolean) {
  if (on) app.checked[id] = Date.now();
  else delete app.checked[id];
  await saveChecked($state.snapshot(app.checked));
}

/** Toggles the mark and offers to take it back. */
export function toggleChecked(id: string) {
  const on = !isChecked(id);
  void setChecked(id, on);
  toast(on ? 'Marcado como revisado' : 'Ya no figura como revisado', 4000, { label: 'Deshacer', run: () => void setChecked(id, !on) });
}

/** Clears every mark; returns a function that puts them back. */
export async function uncheckAll(): Promise<() => Promise<void>> {
  const prev = $state.snapshot(app.checked);
  app.checked = {};
  await saveChecked({});
  return async () => {
    app.checked = prev;
    await saveChecked(prev);
  };
}

/** Changes my contact for a key (name, trust, note, verified). */
export async function setContact(pk: string, patch: Partial<Omit<Contact, 't'>>) {
  if (pk === app.pk) return;
  app.contacts = withContact(await loadContacts(), pk, patch);
  await saveContacts(app.contacts);
  changed();
}

export type TrustChoice = 'yes' | 'none' | 'block';
export const trustOf = (pk: string): TrustChoice => (app.blocked.has(pk) ? 'block' : app.contacts[pk]?.trust ? 'yes' : 'none');

/** Confío / sin opinión / bloqueado. Blocking deletes the key's cases, votes and knocks (provenance.ts blockAuthor). */
export async function setTrust(pk: string, to: TrustChoice): Promise<number> {
  let gone = 0;
  if (to === 'block') gone = await blockAuthor(pk);
  else if (app.blocked.has(pk)) await unblockSender(pk);
  await setContact(pk, { trust: to === 'yes' ? 1 : 0 });
  return gone;
}

export const caseById = (id: string) => app.cases.find((c) => c.id === id);
export const matchesOf = (id: string) =>
  app.matches.filter((m) => m.a === id && !m.no && (m.rank ?? m.score) >= app.settings.minScore).sort((x, y) => (y.rank ?? y.score) - (x.rank ?? x.score) || y.score - x.score);

export const votesOn = (x: string, y: string): Tally => app.votes.get(pairKey(x, y)[0]) ?? { up: 0, down: 0, me: 0 };

/** My vote on a pair: 1 "could be", -1 "it is not", 0 takes it back. The screen updates at once; the store follows. */
export async function vote(x: string, y: string, val: Val) {
  const [p] = pairKey(x, y);
  const t = { ...votesOn(x, y) };
  if (t.me === 1) t.up--;
  else if (t.me === -1) t.down--;
  if (val === 1) t.up++;
  else if (val === -1) t.down++;
  t.me = val;
  app.votes = new Map(app.votes).set(p, t);
  await castVote(x, y, val);
  if (val) void countVote();
}
/** Knocks and replies addressed to me that I have not opened yet. */
export const unseenKnocks = (caseId?: string) =>
  app.knocks.filter((x) => !x.seen && (!caseId || x.c === caseId) && forMe(x, caseById(x.c), app.pk));
/** The badge on Casos. A volunteer's followed cases count only when urgent: the rest goes to the daily summary. */
export const unseenCount = () =>
  app.matches.filter(
    (m) =>
      !m.seen &&
      !m.no &&
      ((m.rank ?? m.score) >= Math.max(70, app.settings.minScore) || (m.uo ?? 0) > 0) &&
      (!app.settings.volunteer || caseById(m.a)?.mine || urgent({ ...m, voted: (m.uo ?? 0) > 0 ? 1 : undefined })),
  ).length + unseenKnocks().length;
/** Candidates I discarded for one of my cases, by candidate id. */
export const discardedOf = (id: string) => new Set(app.matches.filter((m) => m.a === id && m.no).map((m) => m.b));

/** Marks a candidate as "not my pet" (or undoes it). The screen updates at once; the store follows. */
export async function setDiscarded(row: MatchRow, no: 0 | 1) {
  const i = app.matches.findIndex((m) => m.a === row.a && m.b === row.b);
  if (i >= 0) app.matches[i].no = no;
  else app.matches.push({ ...row, no });
  const d = await db();
  const prev = await d.get('matches', [row.a, row.b]);
  await d.put('matches', { ...row, ...prev, seen: 1, no });
  changed();
  // The owner knows their pet best: a discard is also a public "No es", so helpers see it. Restoring takes it back.
  if (caseById(row.a)?.mine) {
    const me = votesOn(row.a, row.b).me;
    if (no && me !== -1) await vote(row.a, row.b, -1);
    else if (!no && me === -1) await vote(row.a, row.b, 0);
  }
}
